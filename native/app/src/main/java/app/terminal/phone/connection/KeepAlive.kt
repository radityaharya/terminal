package app.terminal.phone.connection

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import app.terminal.phone.MainActivity
import app.terminal.phone.R

/** Says that terminals are open, which is what lets their connections live while the app is away. */
class KeepAlive : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val open = intent?.getIntExtra(OPEN, 0) ?: 0
        getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel(CHANNEL, "Open terminals", NotificationManager.IMPORTANCE_LOW))
        val back = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val notification = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.notification)
            .setContentTitle(if (open == 1) "1 terminal open" else "$open terminals open")
            .setContentIntent(back)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(1, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(1, notification)
        }
        if (open == 0) {
            running = false
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
        // Without its sessions there is nothing to hold up, so it is not started again.
        return START_NOT_STICKY
    }

    companion object {
        private const val OPEN = "open"
        private const val CHANNEL = "terminals"

        /** Asked to start and not yet told to end. Only touched on the main thread. */
        private var running = false

        /**
         * Holds the process up while `open` terminals are open. At none the service stops itself:
         * stopping it from outside, before it has shown its notification, makes Android end the app.
         */
        fun update(context: Context, open: Int) {
            val intent = Intent(context, KeepAlive::class.java).putExtra(OPEN, open)
            // Starting is only allowed while the app is on screen.
            runCatching {
                if (open > 0) {
                    context.startForegroundService(intent)
                } else if (running) {
                    context.startService(intent)
                }
            }
            if (open > 0) running = true
        }
    }
}
