package com.custodia.modules

import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.MediaStore
import androidx.core.content.FileProvider
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.HybridBinarizer
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID

/**
 * Leitura de QR Code (US-3.03): foto pela câmera do sistema (sem a permissão CAMERA, como o OCR) ou imagem da
 * galeria, decodificada no aparelho com o ZXing. Só o texto do QR volta para o JS, que valida o conteúdo.
 */
class QrModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx), ActivityEventListener {

  companion object {
    const val NAME = "CustodiaQr"
    private const val REQ_CAMERA = 7331
    private const val REQ_GALLERY = 7332
    private const val MAX_IMAGE = 20 * 1024 * 1024
    private const val MAX_SIDE = 1600
    private const val MAX_TEXT = 4096
  }

  private var pending: Promise? = null
  private var captureFile: File? = null

  init {
    ctx.addActivityEventListener(this)
  }

  override fun getName() = NAME

  private fun begin(promise: Promise): Activity? {
    val activity = ctx.currentActivity
    if (activity == null) {
      promise.reject("E_NO_ACTIVITY", "Tela indisponível")
      return null
    }
    pending?.resolve(null)
    pending = promise
    return activity
  }

  @ReactMethod
  fun scanCamera(promise: Promise) {
    val activity = begin(promise) ?: return
    try {
      val dir = File(ctx.cacheDir, "ocr").apply { mkdirs() }
      // Fotos de QR que sobraram de uma leitura interrompida (o app foi fechado no meio) saem antes da próxima
      dir.listFiles { f -> f.name.startsWith("qr_") }?.forEach { wipeFile(it) }
      val file = File(dir, "qr_${UUID.randomUUID()}.jpg")
      captureFile = file
      val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.ocrprovider", file)
      val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
        putExtra(MediaStore.EXTRA_OUTPUT, uri)
        addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      activity.startActivityForResult(intent, REQ_CAMERA)
    } catch (e: Exception) {
      pending = null
      cleanup()
      promise.reject("E_CAMERA", e.message ?: "Câmera indisponível", e)
    }
  }

  @ReactMethod
  fun scanGallery(promise: Promise) {
    val activity = begin(promise) ?: return
    val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
      type = "image/*"
      addCategory(Intent.CATEGORY_OPENABLE)
    }
    try {
      activity.startActivityForResult(Intent.createChooser(intent, "Escolher imagem do QR Code"), REQ_GALLERY)
    } catch (e: Exception) {
      pending = null
      promise.reject("E_ACTIVITY", e.message, e)
    }
  }

  override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
    if (requestCode != REQ_CAMERA && requestCode != REQ_GALLERY) return
    val promise = pending ?: return
    pending = null
    val file = captureFile
    val uri = data?.data
    if (resultCode != Activity.RESULT_OK || (requestCode == REQ_GALLERY && uri == null)) {
      cleanup()
      return promise.resolve(null)
    }
    Util.io.execute {
      try {
        val bytes = if (requestCode == REQ_CAMERA) file?.takeIf { it.exists() }?.readBytes() else readUri(uri!!)
        if (bytes == null || bytes.isEmpty()) return@execute promise.resolve(null)
        promise.resolve(decode(bytes))
      } catch (e: Exception) {
        promise.reject("E_QR", e.message ?: "Não foi possível ler o QR Code", e)
      } finally {
        cleanup()
      }
    }
  }

  override fun onNewIntent(intent: Intent) {}

  private fun cleanup() {
    captureFile?.let { wipeFile(it) }
    captureFile = null
  }

  /** Sobrescreve com zeros antes de apagar: a foto pode ter a semente do TOTP. */
  private fun wipeFile(f: File) {
    try {
      if (f.isFile) java.io.RandomAccessFile(f, "rws").use { raf -> raf.write(ByteArray(raf.length().coerceAtMost(16L * 1024 * 1024).toInt())) }
    } catch (_: Exception) {
      // segue para o delete
    }
    f.delete()
  }

  private fun readUri(uri: Uri): ByteArray {
    if (uri.scheme != "content") throw SecurityException("Origem de arquivo não permitida")
    return ctx.contentResolver.openInputStream(uri)?.use { input ->
      val out = ByteArrayOutputStream()
      val buf = ByteArray(64 * 1024)
      var total = 0
      while (true) {
        val n = input.read(buf)
        if (n <= 0) break
        total += n
        if (total > MAX_IMAGE) throw IllegalStateException("Imagem maior que 20 MB")
        out.write(buf, 0, n)
      }
      out.toByteArray()
    } ?: ByteArray(0)
  }

  /** Decodifica o QR (null se não houver). A imagem é reduzida para no máximo 1600 px no maior lado. */
  private fun decode(bytes: ByteArray): String? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    var sample = 1
    while (bounds.outWidth / sample > MAX_SIDE * 2 || bounds.outHeight / sample > MAX_SIDE * 2) sample *= 2
    val bmp: Bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
        ?: return null
    try {
      val w = bmp.width
      val h = bmp.height
      val pixels = IntArray(w * h)
      bmp.getPixels(pixels, 0, w, 0, 0, w, h)
      val source = RGBLuminanceSource(w, h, pixels)
      val hints = mapOf(
          DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE),
          DecodeHintType.TRY_HARDER to true,
      )
      val reader = MultiFormatReader().apply { setHints(hints) }
      return try {
        val text = reader.decode(BinaryBitmap(HybridBinarizer(source))).text
        if (text.length > MAX_TEXT) null else text
      } catch (_: com.google.zxing.NotFoundException) {
        null
      }
    } finally {
      bmp.recycle()
    }
  }
}
