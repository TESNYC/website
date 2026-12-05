package com.traveleventstaffing.tessa.widget

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/// Stores the widget snapshot JSON (built by the portal / Tower web
/// pages) in the SharedPreferences file the Android home-screen
/// widget reads, then nudges every placed widget to refresh.
@CapacitorPlugin(name = "TessaWidget")
class TessaWidgetPlugin : Plugin() {

    @PluginMethod
    fun setSnapshot(call: PluginCall) {
        val json = call.getString("json")
        if (json == null) {
            call.reject("missing json")
            return
        }
        val ctx = context
        ctx.getSharedPreferences("tessa_widget", Context.MODE_PRIVATE)
            .edit().putString("snapshot", json).apply()
        val mgr = AppWidgetManager.getInstance(ctx)
        val cn = ComponentName(ctx.packageName, "com.traveleventstaffing.tessa.TessaWidgetProvider")
        val ids = mgr.getAppWidgetIds(cn)
        if (ids.isNotEmpty()) {
            val intent = Intent(AppWidgetManager.ACTION_APPWIDGET_UPDATE).setComponent(cn)
            intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
            ctx.sendBroadcast(intent)
        }
        call.resolve()
    }
}
