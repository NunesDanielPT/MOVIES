package pt.moviesflix.tv

import pt.moviesflix.core.*

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.widget.EditText
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Ligação ao servidor: endereço da API + utilizador (opcional se o servidor não exigir sessão) */
class SetupActivity : AppCompatActivity() {

    private lateinit var server: EditText
    private lateinit var user: EditText
    private lateinit var pass: EditText
    private lateinit var status: TextView
    private lateinit var btnLogin: TextView
    private lateinit var btnGuest: TextView
    private lateinit var btnLogout: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_setup)
        server = findViewById(R.id.server)
        user = findViewById(R.id.user)
        pass = findViewById(R.id.pass)
        status = findViewById(R.id.status)
        btnLogin = findViewById(R.id.btnLogin)
        btnGuest = findViewById(R.id.btnGuest)
        btnLogout = findViewById(R.id.btnLogout)
        findViewById<TextView>(R.id.version).text = "v${BuildConfig.VERSION_NAME}"

        server.setText(Api.prefs.server)
        if (Api.prefs.loggedIn) {
            status.text = "Sessão iniciada como ${Api.prefs.userName ?: "utilizador"}"
            status.setTextColor(0xFFB3B3B3.toInt())
            status.visibility = View.VISIBLE
            btnLogout.visibility = View.VISIBLE
        }

        btnLogin.setOnClickListener { connect(withLogin = true) }
        btnGuest.setOnClickListener { connect(withLogin = false) }
        btnLogout.setOnClickListener {
            Api.prefs.token = null
            Api.prefs.userName = null
            btnLogout.visibility = View.GONE
            status.text = "Sessão terminada"
            status.visibility = View.VISIBLE
        }
        (if (Api.prefs.server.isBlank()) server else btnLogin).requestFocus()
    }

    private fun connect(withLogin: Boolean) {
        val raw = server.text.toString().trim()
        val base = Api.normalize(raw)
        if (base.isEmpty()) return showError("Indica o endereço da API (ex.: api.meudominio.pt)")
        val u = user.text.toString().trim()
        val p = pass.text.toString()
        if (withLogin && (u.isEmpty() || p.isEmpty())) return showError("Indica o utilizador e a palavra-passe")

        setBusy(true)
        status.setTextColor(0xFFB3B3B3.toInt())
        status.text = "A ligar a $base…"
        status.visibility = View.VISIBLE
        lifecycleScope.launch {
            try {
                val cfg = Api.call("/config", baseUrl = base, auth = false) as? JSONObject ?: JSONObject()
                if (withLogin) {
                    val body = JSONObject().put("username", u).put("password", p).put("remember", true)
                    val r = Api.call("/auth/login", "POST", body, baseUrl = base, auth = false) as? JSONObject
                        ?: throw ApiException(0, "Resposta inválida do servidor")
                    Api.prefs.token = r.getString("token")
                    Api.prefs.userName = r.optJSONObject("user")?.let { it.s("display_name") ?: it.s("username") } ?: u
                } else {
                    if (cfg.bool("requireLogin")) throw ApiException(0, "Este servidor exige sessão — entra com o teu utilizador")
                    Api.prefs.token = null
                    Api.prefs.userName = null
                }
                Api.prefs.server = raw
                startActivity(Intent(this@SetupActivity, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
                finish()
            } catch (e: Exception) {
                showError(e.message ?: "Erro")
            } finally {
                setBusy(false)
            }
        }
    }

    private fun showError(msg: String) {
        status.setTextColor(0xFFFF4D57.toInt())
        status.text = msg
        status.visibility = View.VISIBLE
    }

    private fun setBusy(b: Boolean) {
        btnLogin.isEnabled = !b
        btnGuest.isEnabled = !b
        btnLogin.alpha = if (b) 0.5f else 1f
        btnGuest.alpha = if (b) 0.5f else 1f
    }
}
