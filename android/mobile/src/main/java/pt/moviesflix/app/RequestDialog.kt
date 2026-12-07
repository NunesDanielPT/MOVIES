package pt.moviesflix.app

import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import pt.moviesflix.core.*

/** Pedir um título (como "Pedidos" no site): procura no IMDb e envia o pedido ao administrador */
object RequestDialog {
    fun open(a: AppCompatActivity) {
        val box = LinearLayout(a).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(a.dp(22), a.dp(8), a.dp(22), 0)
        }
        box.addView(TextView(a).apply {
            text = "Não encontras o que queres ver? Procura e faz o pedido — o administrador é avisado."
            alpha = 0.75f
            textSize = 13.5f
            setPadding(0, 0, 0, a.dp(10))
        })
        val q = EditText(a).apply {
            hint = "Nome do filme ou série"
            setSingleLine()
            imeOptions = EditorInfo.IME_ACTION_SEARCH
        }
        box.addView(q)
        val dlg = AlertDialog.Builder(a)
            .setTitle("Pedir um título")
            .setView(box)
            .setPositiveButton("Procurar", null)
            .setNegativeButton("Fechar", null)
            .show()
        val go = {
            val text = q.text.toString().trim()
            if (text.isNotEmpty()) search(a, text) { dlg.dismiss() }
        }
        dlg.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener { go() }
        q.setOnEditorActionListener { _, id, _ -> if (id == EditorInfo.IME_ACTION_SEARCH) { go(); true } else false }
    }

    private fun search(a: AppCompatActivity, text: String, done: () -> Unit) = a.lifecycleScope.launch {
        try {
            val res = Api.arr("/requests/search?q=${Api.enc(text)}").objects()
            if (res.isEmpty()) { a.toast("Sem resultados para \"$text\""); return@launch }
            done()
            val labels = res.map { r ->
                val kind = if (r.s("type") == "series") "Série" else "Filme"
                val state = when {
                    r.bool("available") -> " · já disponível"
                    r.s("requested") != null -> " · já pedido"
                    else -> ""
                }
                "${r.s("title") ?: "?"}${r.s("year")?.let { " ($it)" } ?: ""} — $kind$state"
            }.toTypedArray()
            AlertDialog.Builder(a)
                .setTitle("Qual destes?")
                .setItems(labels) { _, i -> confirm(a, res[i]) }
                .setNegativeButton("Cancelar", null)
                .show()
        } catch (e: Exception) { a.fail(e) }
    }

    private fun confirm(a: AppCompatActivity, r: JSONObject) {
        val title = r.s("title") ?: return
        if (r.bool("available")) { a.toast("\"$title\" já está disponível — procura-o na app"); return }
        if (r.s("requested") != null) { a.toast("\"$title\" já foi pedido"); return }
        AlertDialog.Builder(a)
            .setTitle("Pedir \"$title\"?")
            .setMessage("O administrador é avisado e o título aparece quando estiver disponível.")
            .setPositiveButton("Pedir") { _, _ ->
                a.lifecycleScope.launch {
                    try {
                        val body = JSONObject()
                            .put("imdbid", r.s("imdbid"))
                            .put("title", title)
                            .put("year", r.opt("year"))
                            .put("type", r.s("type") ?: "movies")
                            .put("poster", r.s("poster"))
                        Api.call("/requests", "POST", body)
                        a.toast("Pedido enviado: $title")
                    } catch (e: Exception) { a.fail(e) }
                }
            }
            .setNegativeButton("Cancelar", null)
            .show()
    }
}
