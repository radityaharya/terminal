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

/** Says that terminals or ports are open, which is what lets their connections live while the app is away. */
class KeepAlive : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val terminals = intent?.getIntExtra(TERMINALS, 0) ?: 0
        val ports = intent?.getIntExtra(PORTS, 0) ?: 0
        getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel(CHANNEL, "Open connections", NotificationManager.IMPORTANCE_LOW))
        val back = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val notification = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.notification)
            .setContentTitle(describe(terminals, ports))
            .setContentIntent(back)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(1, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(1, notification)
        }
        if (terminals + ports == 0) {
            running = false
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
        // Without its sessions there is nothing to hold up, so it is not started again.
        return START_NOT_STICKY
    }

    companion object {
        private const val TERMINALS = "terminals"
        private const val PORTS = "ports"
        private const val CHANNEL = "terminals"

        /** Asked to start and not yet told to end. Only touched on the main thread. */
        private var running = false

        /**
         * Holds the process up while terminals or ports are open. At none the service stops itself:
         * stopping it from outside, before it has shown its notification, makes Android end the app.
         */
        fun update(context: Context, terminals: Int, ports: Int) {
            val intent = Intent(context, KeepAlive::class.java).putExtra(TERMINALS, terminals).putExtra(PORTS, ports)
            val open = terminals + ports > 0
            // Starting is only allowed while the app is on screen.
            runCatching {
                if (open) {
                    context.startForegroundService(intent)
                } else if (running) {
                    context.startService(intent)
                }
            }
            if (open) running = true
        }

        /** Such as “2 terminals and 1 port open”. */
        fun describe(terminals: Int, ports: Int): String {
            fun count(number: Int, word: String) = "$number $word${if (number == 1) "" else "s"}".takeIf { number > 0 }
            return listOfNotNull(count(terminals, "terminal"), count(ports, "port")).joinToString(" and ") + " open"
        }
    }
}
