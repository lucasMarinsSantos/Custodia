package com.custodia.modules

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbInterface
import android.hardware.usb.UsbManager
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.nfc.tech.IsoDep
import android.os.Build
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReactMethod
import java.io.ByteArrayOutputStream
import java.security.SecureRandom
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Chave física FIDO U2F (US-3.03, RF 47): só transporta as mensagens U2F (APDUs) até a chave e devolve a
 * resposta bruta. A verificação (assinatura P-256, contador) é feita no JS (U2fService.ts).
 *  • NFC: modo leitor (IsoDep), SELECT do applet U2F e REGISTER/AUTHENTICATE.
 *  • USB: HID FIDO (CTAPHID: INIT + MSG em pacotes de 64 bytes), repetindo enquanto a chave pede o toque.
 * Um pedido por vez; `cancel` encerra a espera. Tempo máximo: 30 s.
 */
class FidoModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {

  companion object {
    const val NAME = "CustodiaFido"
    private const val TIMEOUT_MS = 30_000L
    private const val ACTION_USB_PERMISSION = "com.custodia.USB_FIDO_PERMISSION"
    private val U2F_AID = byteArrayOf(0xA0.toByte(), 0x00, 0x00, 0x06, 0x47, 0x2F, 0x00, 0x01)
    private const val SW_OK = 0x9000
    private const val SW_CONDITIONS = 0x6985
    private const val SW_WRONG_DATA = 0x6A80
    private const val HID_PACKET = 64
    private const val CTAPHID_INIT = 0x86.toByte()
    private const val CTAPHID_MSG = 0x83.toByte()
    private const val CTAPHID_KEEPALIVE = 0xBB.toByte()
    private const val CTAPHID_ERROR = 0xBF.toByte()
  }

  override fun getName() = NAME

  /** Pedido em andamento: monta os APDUs e recebe a resposta pelo transporte que achar a chave primeiro. */
  private class Request(val promise: Promise, val apdus: List<ByteArray>, val authenticate: Boolean) {
    val done = AtomicBoolean(false)
  }

  @Volatile private var current: Request? = null
  private var usbReceiver: BroadcastReceiver? = null

  @ReactMethod
  fun status(promise: Promise) {
    val map = Arguments.createMap()
    val nfc = NfcAdapter.getDefaultAdapter(ctx)
    map.putBoolean("nfc", nfc != null)
    map.putBoolean("nfcEnabled", nfc?.isEnabled == true)
    map.putBoolean("usb", ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_USB_HOST))
    promise.resolve(map)
  }

  @ReactMethod
  fun register(challengeB64: String, appB64: String, promise: Promise) {
    val challenge = Util.unb64(challengeB64)
    val app = Util.unb64(appB64)
    if (challenge.size != 32 || app.size != 32) return promise.reject("E_ARGS", "Parâmetros inválidos")
    start(Request(promise, listOf(apdu(0x01, 0x03, challenge + app)), false))
  }

  @ReactMethod
  fun authenticate(challengeB64: String, appB64: String, handles: ReadableArray, promise: Promise) {
    val challenge = Util.unb64(challengeB64)
    val app = Util.unb64(appB64)
    if (challenge.size != 32 || app.size != 32 || handles.size() == 0 || handles.size() > 10) return promise.reject("E_ARGS", "Parâmetros inválidos")
    val list = (0 until handles.size()).map { i ->
      val kh = Util.unb64(handles.getString(i) ?: "")
      if (kh.isEmpty() || kh.size > 255) return promise.reject("E_ARGS", "Identificador inválido")
      // P1 = 0x03: exige o toque (presença do usuário)
      apdu(0x02, 0x03, challenge + app + byteArrayOf(kh.size.toByte()) + kh)
    }
    start(Request(promise, list, true))
  }

  @ReactMethod
  fun cancel(promise: Promise) {
    finish(null, "E_CANCELLED", "Cancelado")
    promise.resolve(null)
  }

  // ---------------------------------------------------------------------------
  private fun apdu(ins: Int, p1: Int, data: ByteArray): ByteArray {
    // Formato estendido (Lc em 3 bytes, Le em 2): aceito pelas chaves U2F por NFC e USB
    val out = ByteArrayOutputStream()
    out.write(byteArrayOf(0x00, ins.toByte(), p1.toByte(), 0x00))
    out.write(0x00)
    out.write((data.size shr 8) and 0xFF)
    out.write(data.size and 0xFF)
    out.write(data)
    out.write(0x00)
    out.write(0x00)
    return out.toByteArray()
  }

  private fun start(req: Request) {
    finish(null, "E_CANCELLED", "Substituído por um novo pedido")
    current = req
    startNfc()
    startUsb()
    // Tempo máximo
    android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
      if (current === req) finish(null, "E_TIMEOUT", "Tempo esgotado. Encoste ou conecte a chave física e tente de novo.")
    }, TIMEOUT_MS)
  }

  private fun finish(result: Any?, code: String? = null, message: String? = null) {
    val req = current ?: return
    if (!req.done.compareAndSet(false, true)) return
    current = null
    stopNfc()
    stopUsb()
    if (code != null) req.promise.reject(code, message) else req.promise.resolve(result)
  }

  private fun deliver(req: Request, index: Int, response: ByteArray) {
    if (current !== req) return
    if (req.authenticate) {
      val map = Arguments.createMap()
      map.putInt("index", index)
      map.putString("response", Util.b64(response))
      finish(map)
    } else {
      finish(Util.b64(response))
    }
  }

  /** Manda os APDUs um a um; no AUTHENTICATE, o primeiro identificador que a chave reconhece vence. */
  private fun run(req: Request, transmit: (ByteArray) -> ByteArray) {
    for ((i, cmd) in req.apdus.withIndex()) {
      val deadline = System.currentTimeMillis() + TIMEOUT_MS
      while (current === req) {
        val resp = transmit(cmd)
        if (resp.size < 2) throw IllegalStateException("Resposta curta da chave")
        val sw = ((resp[resp.size - 2].toInt() and 0xFF) shl 8) or (resp[resp.size - 1].toInt() and 0xFF)
        val body = resp.copyOfRange(0, resp.size - 2)
        when {
          sw == SW_OK -> return deliver(req, i, body)
          sw == SW_CONDITIONS && System.currentTimeMillis() < deadline -> Thread.sleep(250) // espera o toque
          sw == SW_WRONG_DATA && req.authenticate -> break // não é desta chave: tenta o próximo identificador
          else -> return finish(null, "E_FIDO", "A chave física recusou o pedido (código ${Integer.toHexString(sw)}).")
        }
      }
    }
    finish(null, "E_NOT_REGISTERED", "Esta chave física não está cadastrada neste perfil.")
  }

  // ---------------------------------------------------------------------------
  // NFC
  // ---------------------------------------------------------------------------
  private fun startNfc() {
    val activity = ctx.currentActivity ?: return
    val adapter = NfcAdapter.getDefaultAdapter(ctx) ?: return
    if (!adapter.isEnabled) return
    val flags = NfcAdapter.FLAG_READER_NFC_A or NfcAdapter.FLAG_READER_NFC_B or NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK
    try {
      adapter.enableReaderMode(activity, { tag -> onTag(tag) }, flags, null)
    } catch (_: Exception) {}
  }

  private fun stopNfc() {
    val activity = ctx.currentActivity ?: return
    try {
      NfcAdapter.getDefaultAdapter(ctx)?.disableReaderMode(activity)
    } catch (_: Exception) {}
  }

  private fun onTag(tag: Tag) {
    val req = current ?: return
    val iso = IsoDep.get(tag) ?: return
    Util.io.execute {
      try {
        iso.connect()
        iso.timeout = 10_000
        val select = byteArrayOf(0x00, 0xA4.toByte(), 0x04, 0x00, U2F_AID.size.toByte()) + U2F_AID
        val sel = nfcTransmit(iso, select)
        if (sel.size < 2 || sel[sel.size - 2] != 0x90.toByte()) return@execute finish(null, "E_FIDO", "Este cartão NFC não é uma chave FIDO U2F.")
        run(req) { nfcTransmit(iso, it) }
      } catch (e: Exception) {
        finish(null, "E_FIDO", "A chave saiu de perto antes de terminar. Encoste de novo e segure por um instante.")
      } finally {
        try { iso.close() } catch (_: Exception) {}
      }
    }
  }

  /** Envia e junta as respostas em partes (SW 61xx → GET RESPONSE). */
  private fun nfcTransmit(iso: IsoDep, cmd: ByteArray): ByteArray {
    var resp = iso.transceive(cmd)
    val out = ByteArrayOutputStream()
    while (resp.size >= 2 && resp[resp.size - 2] == 0x61.toByte()) {
      out.write(resp, 0, resp.size - 2)
      resp = iso.transceive(byteArrayOf(0x00, 0xC0.toByte(), 0x00, 0x00, resp[resp.size - 1]))
    }
    out.write(resp)
    return out.toByteArray()
  }

  // ---------------------------------------------------------------------------
  // USB (HID FIDO, CTAPHID)
  // ---------------------------------------------------------------------------
  private fun usbManager() = ctx.getSystemService(Context.USB_SERVICE) as? UsbManager

  /** Interface HID com um endpoint de entrada e um de saída de interrupção (padrão das chaves FIDO). */
  private fun fidoInterface(device: UsbDevice): Triple<UsbInterface, UsbEndpoint, UsbEndpoint>? {
    for (i in 0 until device.interfaceCount) {
      val intf = device.getInterface(i)
      if (intf.interfaceClass != UsbConstants.USB_CLASS_HID) continue
      var inEp: UsbEndpoint? = null
      var outEp: UsbEndpoint? = null
      for (e in 0 until intf.endpointCount) {
        val ep = intf.getEndpoint(e)
        if (ep.type != UsbConstants.USB_ENDPOINT_XFER_INT) continue
        if (ep.direction == UsbConstants.USB_DIR_IN) inEp = ep else outEp = ep
      }
      if (inEp != null && outEp != null && inEp.maxPacketSize == HID_PACKET) return Triple(intf, inEp, outEp)
    }
    return null
  }

  private fun startUsb() {
    val manager = usbManager() ?: return
    val device = manager.deviceList.values.firstOrNull { fidoInterface(it) != null }
    if (device == null) {
      // Espera a chave ser conectada
      val receiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, intent: Intent) {
          val d: UsbDevice? =
              if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
              else @Suppress("DEPRECATION") intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)
          when (intent.action) {
            UsbManager.ACTION_USB_DEVICE_ATTACHED -> if (d != null && fidoInterface(d) != null) askPermission(manager, d)
            ACTION_USB_PERMISSION ->
                if (d != null && intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)) useUsb(manager, d)
          }
        }
      }
      listenUsb(receiver, IntentFilter().apply {
        addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
        addAction(ACTION_USB_PERMISSION)
      })
      return
    }
    if (manager.hasPermission(device)) {
      useUsb(manager, device)
    } else {
      val receiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, intent: Intent) {
          if (intent.action == ACTION_USB_PERMISSION && intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)) useUsb(manager, device)
        }
      }
      listenUsb(receiver, IntentFilter(ACTION_USB_PERMISSION))
      askPermission(manager, device)
    }
  }

  private fun listenUsb(receiver: BroadcastReceiver, filter: IntentFilter) {
    stopUsb()
    usbReceiver = receiver
    ContextCompat.registerReceiver(ctx, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
  }

  private fun askPermission(manager: UsbManager, device: UsbDevice) {
    val intent = Intent(ACTION_USB_PERMISSION).setPackage(ctx.packageName)
    val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
    manager.requestPermission(device, PendingIntent.getBroadcast(ctx, 0, intent, flags))
  }

  private fun stopUsb() {
    usbReceiver?.let {
      try { ctx.unregisterReceiver(it) } catch (_: Exception) {}
    }
    usbReceiver = null
  }

  private fun useUsb(manager: UsbManager, device: UsbDevice) {
    val req = current ?: return
    val (intf, inEp, outEp) = fidoInterface(device) ?: return
    Util.io.execute {
      var conn: UsbDeviceConnection? = null
      try {
        conn = manager.openDevice(device) ?: throw IllegalStateException("Não foi possível abrir a chave USB")
        if (!conn.claimInterface(intf, true)) throw IllegalStateException("Chave USB ocupada")
        val c = conn
        val cid = hidInit(c, inEp, outEp)
        run(req) { hidMsg(c, inEp, outEp, cid, it) }
      } catch (e: Exception) {
        finish(null, "E_FIDO", "Falha na comunicação com a chave USB: ${e.message}")
      } finally {
        try {
          conn?.releaseInterface(intf)
          conn?.close()
        } catch (_: Exception) {}
      }
    }
  }

  private fun hidWrite(c: UsbDeviceConnection, ep: UsbEndpoint, packet: ByteArray) {
    if (c.bulkTransfer(ep, packet, packet.size, 2000) < 0) throw IllegalStateException("Escrita USB falhou")
  }

  private fun hidRead(c: UsbDeviceConnection, ep: UsbEndpoint): ByteArray {
    val buf = ByteArray(HID_PACKET)
    val n = c.bulkTransfer(ep, buf, buf.size, 3000)
    if (n < 7) throw IllegalStateException("Leitura USB falhou")
    return buf
  }

  /** Envia uma mensagem CTAPHID em pacotes (inicial com 57 bytes de dados, continuação com 59). */
  private fun hidSend(c: UsbDeviceConnection, out: UsbEndpoint, cid: ByteArray, cmd: Byte, data: ByteArray) {
    var pkt = ByteArray(HID_PACKET)
    System.arraycopy(cid, 0, pkt, 0, 4)
    pkt[4] = cmd
    pkt[5] = ((data.size shr 8) and 0xFF).toByte()
    pkt[6] = (data.size and 0xFF).toByte()
    var off = minOf(57, data.size)
    System.arraycopy(data, 0, pkt, 7, off)
    hidWrite(c, out, pkt)
    var seq = 0
    while (off < data.size) {
      pkt = ByteArray(HID_PACKET)
      System.arraycopy(cid, 0, pkt, 0, 4)
      pkt[4] = seq.toByte()
      val n = minOf(59, data.size - off)
      System.arraycopy(data, off, pkt, 5, n)
      hidWrite(c, out, pkt)
      off += n
      seq++
    }
  }

  /** Lê uma resposta CTAPHID completa, ignorando KEEPALIVE. */
  private fun hidReceive(c: UsbDeviceConnection, inEp: UsbEndpoint, cid: ByteArray, expect: Byte): ByteArray {
    val deadline = System.currentTimeMillis() + TIMEOUT_MS
    while (System.currentTimeMillis() < deadline) {
      val p = hidRead(c, inEp)
      if (!p.copyOfRange(0, 4).contentEquals(cid)) continue
      val cmd = p[4]
      if (cmd == CTAPHID_KEEPALIVE) continue
      if (cmd == CTAPHID_ERROR) throw IllegalStateException("A chave USB devolveu erro ${p[7]}")
      if (cmd != expect) continue
      val len = ((p[5].toInt() and 0xFF) shl 8) or (p[6].toInt() and 0xFF)
      if (len > 7609) throw IllegalStateException("Resposta USB grande demais")
      val out = ByteArrayOutputStream()
      out.write(p, 7, minOf(57, len))
      var seq = 0
      while (out.size() < len) {
        val q = hidRead(c, inEp)
        if (!q.copyOfRange(0, 4).contentEquals(cid) || q[4].toInt() != seq) throw IllegalStateException("Sequência USB inválida")
        out.write(q, 5, minOf(59, len - out.size()))
        seq++
      }
      return out.toByteArray()
    }
    throw IllegalStateException("Tempo esgotado na chave USB")
  }

  private fun hidInit(c: UsbDeviceConnection, inEp: UsbEndpoint, outEp: UsbEndpoint): ByteArray {
    val broadcast = byteArrayOf(-1, -1, -1, -1)
    val nonce = ByteArray(8).also { SecureRandom().nextBytes(it) }
    hidSend(c, outEp, broadcast, CTAPHID_INIT, nonce)
    val deadline = System.currentTimeMillis() + 5000
    while (System.currentTimeMillis() < deadline) {
      val resp = hidReceive(c, inEp, broadcast, CTAPHID_INIT)
      if (resp.size >= 12 && resp.copyOfRange(0, 8).contentEquals(nonce)) return resp.copyOfRange(8, 12)
    }
    throw IllegalStateException("A chave USB não respondeu ao INIT")
  }

  private fun hidMsg(c: UsbDeviceConnection, inEp: UsbEndpoint, outEp: UsbEndpoint, cid: ByteArray, apdu: ByteArray): ByteArray {
    hidSend(c, outEp, cid, CTAPHID_MSG, apdu)
    return hidReceive(c, inEp, cid, CTAPHID_MSG)
  }
}
