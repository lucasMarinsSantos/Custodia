package com.custodia.modules

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothServerSocket
import android.bluetooth.BluetoothSocket
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStream
import java.util.UUID

/**
 * Proximidade por Bluetooth clássico (US-3.01, RF 50): canal de texto (uma mensagem JSON por linha) entre dois
 * aparelhos já pareados. Não há criptografia aqui: o JS faz X25519 efêmero + código de conferência e cifra o
 * conteúdo (ShareService.ProximitySession). Eventos: "CustodiaBtMessage" { text } e "CustodiaBtState" { state }.
 */
class BluetoothModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {

  companion object {
    const val NAME = "CustodiaBluetooth"
    private val SERVICE_UUID: UUID = UUID.fromString("6f1a8c2e-3b7d-4c55-9a1e-2d4f6b8c0e13")
    private const val MAX_LINE = 512 * 1024
  }

  override fun getName() = NAME

  @Volatile private var server: BluetoothServerSocket? = null
  @Volatile private var socket: BluetoothSocket? = null
  @Volatile private var out: OutputStream? = null

  private fun adapter(): BluetoothAdapter? = (ctx.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter

  private fun hasConnectPermission() =
      Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
          ContextCompat.checkSelfPermission(ctx, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED

  private fun emit(event: String, key: String, value: String) {
    val map = Arguments.createMap()
    map.putString(key, value)
    try {
      ctx.emitDeviceEvent(event, map)
    } catch (_: Exception) {}
  }

  @ReactMethod fun addListener(eventName: String) {}

  @ReactMethod fun removeListeners(count: Int) {}

  @ReactMethod
  fun status(promise: Promise) {
    val a = adapter()
    val map = Arguments.createMap()
    map.putBoolean("available", a != null)
    map.putBoolean("enabled", a?.isEnabled == true)
    map.putBoolean("permission", hasConnectPermission())
    promise.resolve(map)
  }

  /** Aparelhos já pareados (nome e endereço). Exige BLUETOOTH_CONNECT no Android 12+. */
  @SuppressLint("MissingPermission")
  @ReactMethod
  fun pairedDevices(promise: Promise) {
    val a = adapter() ?: return promise.reject("E_BT", "Bluetooth indisponível")
    if (!hasConnectPermission()) return promise.reject("E_PERMISSION", "Permissão de Bluetooth negada")
    val list = Arguments.createArray()
    for (d in a.bondedDevices ?: emptySet()) {
      val m = Arguments.createMap()
      m.putString("name", d.name ?: d.address)
      m.putString("address", d.address)
      list.pushMap(m)
    }
    promise.resolve(list)
  }

  /** Recebedor: espera uma conexão (um aparelho por vez). */
  @SuppressLint("MissingPermission")
  @ReactMethod
  fun listen(promise: Promise) {
    val a = adapter() ?: return promise.reject("E_BT", "Bluetooth indisponível")
    if (!hasConnectPermission()) return promise.reject("E_PERMISSION", "Permissão de Bluetooth negada")
    closeAll()
    Util.io.execute {
      try {
        val ss = a.listenUsingRfcommWithServiceRecord("Custódia", SERVICE_UUID)
        server = ss
        emit("CustodiaBtState", "state", "listening")
        val s = ss.accept(120_000)
        try { ss.close() } catch (_: Exception) {}
        server = null
        attach(s)
        promise.resolve(true)
      } catch (e: Exception) {
        closeAll()
        promise.reject("E_BT", e.message ?: "Nenhum aparelho conectou")
      }
    }
  }

  /** Remetente: conecta num aparelho pareado. */
  @SuppressLint("MissingPermission")
  @ReactMethod
  fun connect(address: String, promise: Promise) {
    val a = adapter() ?: return promise.reject("E_BT", "Bluetooth indisponível")
    if (!hasConnectPermission()) return promise.reject("E_PERMISSION", "Permissão de Bluetooth negada")
    if (!BluetoothAdapter.checkBluetoothAddress(address)) return promise.reject("E_ARGS", "Endereço inválido")
    closeAll()
    Util.io.execute {
      try {
        val device = a.getRemoteDevice(address)
        val s = device.createRfcommSocketToServiceRecord(SERVICE_UUID)
        s.connect()
        attach(s)
        promise.resolve(true)
      } catch (e: Exception) {
        closeAll()
        promise.reject("E_BT", "Não foi possível conectar. Abra \"Receber por proximidade\" no outro aparelho.")
      }
    }
  }

  private fun attach(s: BluetoothSocket) {
    socket = s
    out = s.outputStream
    emit("CustodiaBtState", "state", "connected")
    Util.io.execute {
      try {
        val reader = BufferedReader(InputStreamReader(s.inputStream, Charsets.UTF_8))
        val sb = StringBuilder()
        while (true) {
          val c = reader.read()
          if (c < 0) break
          if (c == '\n'.code) {
            emit("CustodiaBtMessage", "text", sb.toString())
            sb.setLength(0)
          } else {
            sb.append(c.toChar())
            if (sb.length > MAX_LINE) throw IllegalStateException("Mensagem grande demais")
          }
        }
      } catch (_: Exception) {
      } finally {
        emit("CustodiaBtState", "state", "closed")
        closeAll()
      }
    }
  }

  @ReactMethod
  fun send(text: String, promise: Promise) {
    val o = out ?: return promise.reject("E_BT", "Sem conexão")
    if (text.length > MAX_LINE || text.contains('\n')) return promise.reject("E_ARGS", "Mensagem inválida")
    Util.io.execute {
      try {
        o.write((text + "\n").toByteArray(Charsets.UTF_8))
        o.flush()
        promise.resolve(null)
      } catch (e: Exception) {
        promise.reject("E_BT", e.message ?: "Falha ao enviar")
      }
    }
  }

  @ReactMethod
  fun close(promise: Promise) {
    closeAll()
    promise.resolve(null)
  }

  private fun closeAll() {
    try { server?.close() } catch (_: Exception) {}
    try { socket?.close() } catch (_: Exception) {}
    server = null
    socket = null
    out = null
  }
}
