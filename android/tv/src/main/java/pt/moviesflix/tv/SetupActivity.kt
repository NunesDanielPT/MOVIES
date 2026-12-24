package pt.moviesflix.tv

import pt.moviesflix.core.*

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.widget.EditText
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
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
    private var pollJob: Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_setup)
        CrashLog.showIfAny(this)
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
        findViewById<TextView>(R.id.btnSubs).setOnClickListener { SubtitleSettingsActivity.open(this) }
        findViewById<TextView>(R.id.btnProfile).apply {
            visibility = if (Api.prefs.loggedIn) android.view.View.VISIBLE else android.view.View.GONE
            setOnClickListener { startActivity(ProfilePickerActivity.intent(this@SetupActivity)) }
        }
        findViewById<TextView>(R.id.btnUpdate).setOnClickListener { Updater.checkNow(this, "tv-latest", BuildConfig.VERSION_CODE) }
        btnLogout.setOnClickListener {
            pollJob?.cancel()
            setBusy(false)
            Api.logout()
            btnLogout.visibility = View.GONE
            status.text = "Sessão terminada"
            status.visibility = View.VISIBLE
        }
        (if (Api.prefs.server.isBlank()) server else btnLogin).requestFocus()
        // aberto com uma sessão à espera de aprovação → continua à espera
        if (Api.prefs.loggedIn && Api.prefs.server.isNotBlank()) {
            lifecycleScope.launch {
                try { Api.call("/auth/me") } catch (e: ApiException) { if (e.pending) waitApproval() } catch (_: Exception) { }
            }
        }
    }

    /** à espera que o administrador aprove esta TV (verifica de 5 em 5 s e entra sozinha) */
    private fun waitApproval() {
        setBusy(true)
        status.setTextColor(0xFFF5A623.toInt())
        status.text = "À espera de aprovação do administrador…\nEsta TV é nova nesta conta. Assim que for aprovada, entra sozinha."
        status.visibility = View.VISIBLE
        btnLogout.visibility = View.VISIBLE
        btnLogout.text = "Cancelar e sair"
        btnLogout.requestFocus()
        pollJob?.cancel()
        pollJob = lifecycleScope.launch {
            while (true) {
                delay(5000)
                try {
                    Api.call("/auth/me")
                    startActivity(Intent(this@SetupActivity, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
                    finish()
                    return@launch
                } catch (e: ApiException) {
                    if (!e.pending) { setBusy(false); showError(e.message ?: "Erro"); return@launch }
                } catch (_: Exception) { }
            }
        }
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
                        .put("device", Api.deviceJson("tv"))
                    val r = Api.call("/auth/login", "POST", body, baseUrl = base, auth = false) as? JSONObject
                        ?: throw ApiException(0, "Resposta inválida do servidor")
                    Api.prefs.token = r.getString("token")
                    Api.prefs.userName = r.optJSONObject("user")?.let { it.s("display_name") ?: it.s("username") } ?: u
                    Api.rememberUser(r.optJSONObject("user"))
                    if (r.optBoolean("pending")) {
                        Api.prefs.server = raw
                        status.post { waitApproval() }
                        return@launch
                    }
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
