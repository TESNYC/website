package com.traveleventstaffing.tessa

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import org.json.JSONObject

/// TES ONSITE home-screen widget. Renders the snapshot JSON the web
/// pages write through the TessaWidget plugin: the boss face shows
/// today's crew + what we owe; the staff face shows the signed-in
/// staffer's next shift + what they're owed. One widget, two faces —
/// the snapshot carries the role. See app/WIDGETS_PLAN.md.
class TessaWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, mgr: AppWidgetManager, ids: IntArray) {
        for (id in ids) updateOne(context, mgr, id)
    }

    companion object {
        fun updateOne(context: Context, mgr: AppWidgetManager, id: Int) {
            val views = RemoteViews(context.packageName, R.layout.tessa_widget)
            val raw = context.getSharedPreferences("tessa_widget", Context.MODE_PRIVATE)
                .getString("snapshot", null)
            var title = "TES ONSITE"
            var line1 = "Open the app to load your snapshot"
            var line2 = ""
            var line3 = ""
            if (raw != null) {
                try {
                    val o = JSONObject(raw)
                    title = "TES ONSITE — " + o.optString("title", "")
                    line1 = o.optString("line1", line1)
                    line2 = o.optString("line2", "")
                    line3 = o.optString("line3", "")
                } catch (e: Exception) {
                    // Corrupt snapshot: keep the placeholders.
                }
            }
            views.setTextViewText(R.id.widgetTitle, title)
            views.setTextViewText(R.id.widgetLine1, line1)
            views.setTextViewText(R.id.widgetLine2, line2)
            views.setTextViewText(R.id.widgetLine3, line3)
            val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
            if (launch != null) {
                launch.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                val pi = PendingIntent.getActivity(
                    context, 0, launch,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                views.setOnClickPendingIntent(R.id.widgetRoot, pi)
            }
            mgr.updateAppWidget(id, views)
        }
    }
}
