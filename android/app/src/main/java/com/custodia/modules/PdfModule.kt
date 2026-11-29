package com.custodia.modules

import android.graphics.Color
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.tom_roush.pdfbox.android.PDFBoxResourceLoader
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.pdmodel.PDPage
import com.tom_roush.pdfbox.pdmodel.PDPageContentStream
import com.tom_roush.pdfbox.pdmodel.common.PDRectangle
import com.tom_roush.pdfbox.pdmodel.encryption.AccessPermission
import com.tom_roush.pdfbox.pdmodel.encryption.StandardProtectionPolicy
import com.tom_roush.pdfbox.pdmodel.font.PDFont
import com.tom_roush.pdfbox.pdmodel.font.PDType1Font
import java.io.ByteArrayOutputStream
import java.security.SecureRandom
import org.json.JSONObject

/**
 * PDF dos relatórios e da exportação por pasta (US-3.07, RF 26 e 33). Recebe um documento simples (título,
 * seções com linhas de texto e gráficos de barras) e desenha com pdfbox-android. Com senha, cifra com AES-256
 * (a senha abre e imprime; editar exige a senha de dono, aleatória). O arquivo nunca é gravado em disco aqui:
 * volta em base64 para o JS salvar pelo seletor do sistema.
 */
class PdfModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {

  companion object {
    const val NAME = "CustodiaPdf"
    private const val MARGIN = 48f
    private const val MAX_JSON = 4 * 1024 * 1024
  }

  override fun getName() = NAME

  private var initialized = false

  /** Troca o que a fonte padrão (WinAnsi) não sabe desenhar por "?" (o texto do usuário é livre). */
  private fun safe(font: PDFont, text: String): String {
    val sb = StringBuilder()
    for (ch in text) {
      val c = if (ch.code < 32) ' ' else ch
      try {
        font.encode(c.toString())
        sb.append(c)
      } catch (_: Exception) {
        sb.append('?')
      }
    }
    return sb.toString()
  }

  /** Quebra o texto na largura da página. */
  private fun wrap(font: PDFont, size: Float, text: String, width: Float): List<String> {
    val out = mutableListOf<String>()
    var line = StringBuilder()
    for (word in text.split(' ')) {
      val candidate = if (line.isEmpty()) word else "$line $word"
      if (font.getStringWidth(candidate) / 1000 * size <= width) {
        line = StringBuilder(candidate)
      } else {
        if (line.isNotEmpty()) out.add(line.toString())
        var w = word
        while (font.getStringWidth(w) / 1000 * size > width && w.length > 1) {
          var cut = w.length
          while (cut > 1 && font.getStringWidth(w.substring(0, cut)) / 1000 * size > width) cut--
          out.add(w.substring(0, cut))
          w = w.substring(cut)
        }
        line = StringBuilder(w)
      }
    }
    if (line.isNotEmpty()) out.add(line.toString())
    return out
  }

  private class Writer(val doc: PDDocument) {
    var page = PDPage(PDRectangle.A4)
    var stream: PDPageContentStream
    var y = 0f

    init {
      doc.addPage(page)
      stream = PDPageContentStream(doc, page)
      y = page.mediaBox.height - MARGIN
    }

    fun ensure(space: Float) {
      if (y - space >= MARGIN) return
      stream.close()
      page = PDPage(PDRectangle.A4)
      doc.addPage(page)
      stream = PDPageContentStream(doc, page)
      y = page.mediaBox.height - MARGIN
    }

    fun text(font: PDFont, size: Float, s: String, x: Float = MARGIN) {
      ensure(size + 6)
      stream.beginText()
      stream.setFont(font, size)
      stream.newLineAtOffset(x, y - size)
      stream.showText(s)
      stream.endText()
      y -= size + 6
    }
  }

  @ReactMethod
  fun create(json: String, password: String, promise: Promise) {
    if (json.length > MAX_JSON) return promise.reject("E_ARGS", "Documento grande demais")
    Util.io.execute {
      var doc: PDDocument? = null
      try {
        if (!initialized) {
          PDFBoxResourceLoader.init(ctx.applicationContext)
          initialized = true
        }
        val spec = JSONObject(json)
        doc = PDDocument()
        val regular: PDFont = PDType1Font.HELVETICA
        val bold: PDFont = PDType1Font.HELVETICA_BOLD
        val w = Writer(doc)
        val width = w.page.mediaBox.width - 2 * MARGIN
        for (l in wrap(bold, 18f, safe(bold, spec.optString("title").take(200)), width)) w.text(bold, 18f, l)
        val subtitle = spec.optString("subtitle")
        if (subtitle.isNotEmpty()) for (l in wrap(regular, 10f, safe(regular, subtitle.take(300)), width)) w.text(regular, 10f, l)
        w.y -= 8
        val sections = spec.optJSONArray("sections")
        for (i in 0 until (sections?.length() ?: 0)) {
          val s = sections!!.getJSONObject(i)
          w.ensure(40f)
          w.y -= 6
          for (l in wrap(bold, 13f, safe(bold, s.optString("heading").take(200)), width)) w.text(bold, 13f, l)
          val lines = s.optJSONArray("lines")
          for (j in 0 until (lines?.length() ?: 0)) {
            for (l in wrap(regular, 10f, safe(regular, lines!!.optString(j).take(2000)), width)) w.text(regular, 10f, l)
          }
          val bars = s.optJSONArray("bars")
          if (bars != null && bars.length() > 0) {
            var max = 1.0
            for (j in 0 until bars.length()) max = maxOf(max, bars.getJSONObject(j).optDouble("value", 0.0))
            for (j in 0 until minOf(bars.length(), 24)) {
              val b = bars.getJSONObject(j)
              val value = b.optDouble("value", 0.0).coerceAtLeast(0.0)
              w.ensure(18f)
              val color = try { Color.parseColor(b.optString("color", "#0D9488")) } catch (_: Exception) { Color.DKGRAY }
              w.stream.setNonStrokingColor(Color.red(color) / 255f, Color.green(color) / 255f, Color.blue(color) / 255f)
              val barW = ((value / max) * (width - 160)).toFloat()
              w.stream.addRect(MARGIN + 110, w.y - 12, maxOf(barW, 1f), 10f)
              w.stream.fill()
              w.stream.setNonStrokingColor(0f, 0f, 0f)
              w.stream.beginText()
              w.stream.setFont(regular, 9f)
              w.stream.newLineAtOffset(MARGIN, w.y - 11)
              w.stream.showText(safe(regular, b.optString("label").take(24)))
              w.stream.endText()
              w.stream.beginText()
              w.stream.newLineAtOffset(MARGIN + 116 + barW, w.y - 11)
              w.stream.showText(if (value % 1.0 == 0.0) value.toLong().toString() else "%.1f".format(value))
              w.stream.endText()
              w.y -= 16
            }
          }
        }
        w.stream.close()
        if (password.isNotEmpty()) {
          val owner = ByteArray(24).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
          val perms = AccessPermission().apply {
            setCanModify(false)
            setCanExtractContent(false)
            setCanPrint(true)
          }
          doc.protect(StandardProtectionPolicy(owner, password, perms).apply { encryptionKeyLength = 256 })
        }
        val out = ByteArrayOutputStream()
        doc.save(out)
        promise.resolve(Util.b64(out.toByteArray()))
      } catch (e: Exception) {
        promise.reject("E_PDF", e.message ?: "Falha ao gerar o PDF", e)
      } finally {
        try { doc?.close() } catch (_: Exception) {}
      }
    }
  }
}
