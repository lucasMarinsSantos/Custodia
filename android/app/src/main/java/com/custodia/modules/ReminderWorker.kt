package com.custodia.modules

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.Worker
import androidx.work.WorkerParameters

/**
 * Lembrete com o app fechado (M-03): só o que não precisa da chave do cofre. O texto é fixo e não tem nenhum dado
 * do cofre ("backup atrasado", "verificação de vazamentos pendente"). O backup e a consulta continuam no desbloqueio.
 */
class ReminderWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {

  companion object {
    const val CHANNEL = "custodia_reminders"
    const val KEY_KIND = "kind"
  }

  @SuppressLint("MissingPermission")
  override fun doWork(): Result {
    val ctx = applicationContext
    val (title, body) =
        when (inputData.getString(KEY_KIND)) {
          "backup" -> "Backup do cofre atrasado" to "Abra o Custódia para fazer o backup cifrado."
          "breach" -> "Verificação de vazamentos pendente" to "Abra o Custódia para conferir se alguma senha vazou."
          else -> return Result.success()
        }
    val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (nm.getNotificationChannel(CHANNEL) == null) {
      nm.createNotificationChannel(NotificationChannel(CHANNEL, "Lembretes", NotificationManager.IMPORTANCE_DEFAULT))
    }
    val granted = Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    if (!granted) return Result.success()
    val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)
    val pi = launch?.let { PendingIntent.getActivity(ctx, 1, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT) }
    val b = NotificationCompat.Builder(ctx, CHANNEL)
        .setSmallIcon(android.R.drawable.ic_lock_idle_lock)
        .setContentTitle(title)
        .setContentText(body)
        .setAutoCancel(true)
        // Na tela bloqueada aparece só um texto neutro, sem dizer que há um gerenciador de senhas
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .setPublicVersion(
            NotificationCompat.Builder(ctx, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_lock_idle_lock)
                .setContentTitle("Lembrete")
                .setContentText("Abra o app para ver.")
                .build())
    if (pi != null) b.setContentIntent(pi)
    NotificationManagerCompat.from(ctx).notify(title.hashCode(), b.build())
    return Result.success()
  }
}
