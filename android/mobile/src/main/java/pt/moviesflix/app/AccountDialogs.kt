package pt.moviesflix.app

import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.CheckBox
import android.widget.EditText
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import pt.moviesflix.core.*

/** "A minha conta" no telemóvel: nome e cor do perfil, palavra-passe e aparelhos com sessão */
object AccountDialogs {
    private val COLORS = listOf(
        "#e50914", "#f97316", "#f5a623", "#eab308", "#2bb673", "#14b8a6",
        "#06b6d4", "#3b82f6", "#6366f1", "#a855f7", "#ec4899", "#64748b",
    )

    fun open(a: AppCompatActivity, onChanged: () -> Unit) {
        AlertDialog.Builder(a)
            .setTitle("A minha conta")
            .setItems(arrayOf("Pedir um filme ou série", "Fotografia de perfil", "Nome e cor do perfil", "Mudar palavra-passe", "Os meus aparelhos")) { _, which ->
                when (which) {
                    0 -> RequestDialog.open(a)
                    1 -> photo(a)
                    2 -> profile(a, onChanged)
                    3 -> password(a)
                    else -> devices(a)
                }
            }
            .setNegativeButton("Fechar", null)
            .show()
    }

    private fun photo(a: AppCompatActivity) {
        val main = a as? MainActivity ?: return
        val has = Api.prefs.avatarV != null
        val opts = if (has) arrayOf("Escolher outra fotografia", "Tirar a fotografia") else arrayOf("Escolher uma fotografia")
        AlertDialog.Builder(a)
            .setTitle("Fotografia de perfil")
            .setItems(opts) { _, i -> if (i == 0) main.choosePhoto() else main.removePhoto() }
            .setNegativeButton("Cancelar", null)
            .show()
    }

    private fun box(a: AppCompatActivity): LinearLayout = LinearLayout(a).apply {
        orientation = LinearLayout.VERTICAL
        val p = a.dp(22)
        setPadding(p, a.dp(10), p, 0)
    }

    private fun label(a: AppCompatActivity, text: String) = TextView(a).apply {
        this.text = text
        textSize = 13f
        alpha = 0.7f
        setPadding(0, a.dp(12), 0, a.dp(4))
    }

    private fun swatch(a: AppCompatActivity, hex: String, selected: Boolean): GradientDrawable = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(Color.parseColor(hex))
        if (selected) setStroke(a.dp(3), Color.WHITE)
    }

    private fun profile(a: AppCompatActivity, onChanged: () -> Unit) {
        val root = box(a)
        root.addView(label(a, "Nome a mostrar"))
        val name = EditText(a).apply { setText(Api.prefs.userName ?: ""); setSingleLine() }
        root.addView(name)
        root.addView(label(a, "Cor do perfil"))
        var chosen = Api.prefs.userColor?.lowercase() ?: COLORS[0]
        val row = LinearLayout(a).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val views = mutableListOf<Pair<String, View>>()
        fun refresh() = views.forEach { (hex, v) -> v.background = swatch(a, hex, hex == chosen) }
        COLORS.forEach { hex ->
            val v = View(a)
            val size = a.dp(38)
            v.layoutParams = LinearLayout.LayoutParams(size, size).apply { marginEnd = a.dp(10) }
            v.setOnClickListener { chosen = hex; refresh() }
            views += hex to v
            row.addView(v)
        }
        refresh()
        root.addView(HorizontalScrollView(a).apply { addView(row); setPadding(0, a.dp(4), 0, a.dp(8)) })

        val dlg = AlertDialog.Builder(a)
            .setTitle("Nome e cor do perfil")
            .setView(root)
            .setPositiveButton("Guardar", null)
            .setNegativeButton("Cancelar", null)
            .show()
        dlg.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val n = name.text.toString().trim()
            if (n.isEmpty()) { a.toast("O nome não pode ficar vazio"); return@setOnClickListener }
            a.lifecycleScope.launch {
                try {
                    val u = Api.call("/auth/me", "PUT", JSONObject().put("display_name", n).put("color", chosen)) as? JSONObject
                    Api.prefs.userName = u?.s("display_name") ?: n
                    Api.prefs.userColor = u?.s("color") ?: chosen
                    a.toast("Perfil atualizado")
                    dlg.dismiss()
                    onChanged()
                } catch (e: Exception) { a.fail(e) }
            }
        }
    }

    private fun password(a: AppCompatActivity) {
        val root = box(a)
        fun field(hint: String) = EditText(a).apply {
            this.hint = hint
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            setSingleLine()
        }
        val cur = field("Palavra-passe atual")
        val next = field("Palavra-passe nova")
        val again = field("Repete a palavra-passe nova")
        val others = CheckBox(a).apply { text = "Terminar a sessão nos outros aparelhos"; isChecked = true }
        listOf(cur, next, again, others).forEach { root.addView(it) }

        val dlg = AlertDialog.Builder(a)
            .setTitle("Mudar palavra-passe")
            .setView(root)
            .setPositiveButton("Mudar", null)
            .setNegativeButton("Cancelar", null)
            .show()
        dlg.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val n = next.text.toString()
            when {
                cur.text.isEmpty() -> { a.toast("Indica a palavra-passe atual"); return@setOnClickListener }
                n.length < 4 -> { a.toast("A palavra-passe nova tem de ter pelo menos 4 caracteres"); return@setOnClickListener }
                n != again.text.toString() -> { a.toast("As palavras-passe novas não coincidem"); return@setOnClickListener }
            }
            a.lifecycleScope.launch {
                try {
                    val body = JSONObject().put("password", n).put("current_password", cur.text.toString()).put("logout_others", others.isChecked)
                    val r = Api.call("/auth/me", "PUT", body) as? JSONObject
                    r?.s("token")?.let { Api.prefs.token = it }
                    a.toast(if (others.isChecked) "Palavra-passe mudada · saíste dos outros aparelhos" else "Palavra-passe mudada")
                    dlg.dismiss()
                } catch (e: Exception) { a.fail(e) }
            }
        }
    }

    private fun ago(iso: String?): String {
        if (iso.isNullOrBlank()) return ""
        return try {
            val t = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", java.util.Locale.US).apply { timeZone = java.util.TimeZone.getTimeZone("UTC") }.parse(iso.take(19))?.time ?: return ""
            val s = (System.currentTimeMillis() - t) / 1000
            when {
                s < 90 -> "ativo agora"
                s < 3600 -> "ativo há ${s / 60} min"
                s < 86400 -> "ativo há ${s / 3600} h"
                else -> "ativo há ${s / 86400} dias"
            }
        } catch (_: Exception) { "" }
    }

    private fun devices(a: AppCompatActivity) {
        a.lifecycleScope.launch {
            val list = try { Api.call("/auth/devices") as? JSONArray ?: JSONArray() } catch (e: Exception) { a.fail(e); return@launch }
            val items = (0 until list.length()).map { list.getJSONObject(it) }
                .filter { it.s("status") == "active" || it.s("status") == "pending" }
            val labels = items.map { d ->
                val where = listOfNotNull(d.s("location"), if (d.bool("current")) "este aparelho" else ago(d.s("last_seen")).ifBlank { null })
                "${d.s("name") ?: "Aparelho"}\n${where.joinToString(" · ")}"
            }.toTypedArray()
            AlertDialog.Builder(a)
                .setTitle("Os meus aparelhos")
                .setItems(labels) { _, i ->
                    val d = items[i]
                    if (d.bool("current")) { a.toast("Este é o aparelho que estás a usar"); return@setItems }
                    AlertDialog.Builder(a)
                        .setTitle("Terminar sessão?")
                        .setMessage("\"${d.s("name")}\" sai da tua conta e tem de voltar a fazer login.")
                        .setPositiveButton("Terminar sessão") { _, _ ->
                            a.lifecycleScope.launch {
                                try {
                                    Api.call("/auth/devices/${Api.enc(d.s("id") ?: "")}", "DELETE")
                                    a.toast("Sessão terminada")
                                } catch (e: Exception) { a.fail(e) }
                            }
                        }
                        .setNegativeButton("Cancelar", null)
                        .show()
                }
                .setNegativeButton("Fechar", null)
                .show()
        }
    }
}
