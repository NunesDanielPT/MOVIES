package pt.moviesflix.app

import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.content.Intent
import android.os.Bundle
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.ProgressBar
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.animation.doOnEnd
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import pt.moviesflix.core.*

/* ---------------- abertura animada ---------------- */

class SplashActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_splash)
        val logo = findViewById<TextView>(R.id.logo)
        logo.redGradient()
        logo.alpha = 0f
        logo.scaleX = 0.6f
        logo.scaleY = 0.6f
        val appear = AnimatorSet().apply {
            playTogether(
                ObjectAnimator.ofFloat(logo, View.ALPHA, 0f, 1f),
                ObjectAnimator.ofFloat(logo, View.SCALE_X, 0.6f, 1.1f),
                ObjectAnimator.ofFloat(logo, View.SCALE_Y, 0.6f, 1.1f),
            )
            duration = 650
        }
        val zoom = AnimatorSet().apply {
            playTogether(
                ObjectAnimator.ofFloat(logo, View.ALPHA, 1f, 0f),
                ObjectAnimator.ofFloat(logo, View.SCALE_X, 1.1f, 7f),
                ObjectAnimator.ofFloat(logo, View.SCALE_Y, 1.1f, 7f),
            )
            startDelay = 250
            duration = 450
        }
        AnimatorSet().apply {
            playSequentially(appear, zoom)
            doOnEnd { next() }
            start()
        }
    }

    private fun next() {
        if (isFinishing) return
        val target = if (Api.prefs.server.isBlank()) LoginActivity::class.java else MainActivity::class.java
        startActivity(Intent(this, target))
        @Suppress("DEPRECATION")
        overridePendingTransition(android.R.anim.fade_in, android.R.anim.fade_out)
        finish()
    }
}

/* ---------------- iniciar sessão ---------------- */

class LoginActivity : AppCompatActivity() {
    private lateinit var server: EditText
    private lateinit var user: EditText
    private lateinit var pass: EditText
    private lateinit var status: TextView
    private lateinit var btnLogin: TextView
    private lateinit var busy: ProgressBar
    private var pollJob: Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_login)
        findViewById<TextView>(R.id.logo).redGradient()
        server = findViewById(R.id.server)
        user = findViewById(R.id.user)
        pass = findViewById(R.id.pass)
        status = findViewById(R.id.status)
        btnLogin = findViewById(R.id.btnLogin)
        busy = findViewById(R.id.busy)
        findViewById<TextView>(R.id.version).text = "MOVIESFLIX v${BuildConfig.VERSION_NAME}"

        server.setText(Api.prefs.server)
        val logout = findViewById<TextView>(R.id.btnLogout)
        if (Api.prefs.loggedIn) {
            logout.visibility = View.VISIBLE
            logout.text = "Terminar a sessão de ${Api.prefs.userName ?: "utilizador"}"
        }
        logout.setOnClickListener {
            pollJob?.cancel()
            Api.logout()
            logout.visibility = View.GONE
            busy.visibility = View.GONE
            btnLogin.isEnabled = true
            status.visibility = View.GONE
            toast("Sessão terminada")
        }
        // aberto com uma sessão à espera de aprovação → continua à espera
        if (Api.prefs.loggedIn && Api.prefs.server.isNotBlank()) {
            lifecycleScope.launch {
                try { Api.call("/auth/me") } catch (e: ApiException) { if (e.pending) waitApproval() } catch (_: Exception) { }
            }
        }

        val show = findViewById<TextView>(R.id.showPass)
        show.setOnClickListener {
            val hidden = pass.inputType and InputType.TYPE_TEXT_VARIATION_PASSWORD != 0
            pass.inputType = InputType.TYPE_CLASS_TEXT or (if (hidden) InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD else InputType.TYPE_TEXT_VARIATION_PASSWORD)
            pass.setSelection(pass.text.length)
            show.text = if (hidden) "OCULTAR" else "MOSTRAR"
        }
        pass.setOnEditorActionListener { _, a, _ -> if (a == EditorInfo.IME_ACTION_GO) { connect(true); true } else false }
        btnLogin.setOnClickListener { connect(true) }
        findViewById<View>(R.id.btnGuest).setOnClickListener { connect(false) }
    }

    private fun connect(withLogin: Boolean) {
        val raw = server.text.toString().trim()
        val base = Api.normalize(raw)
        if (base.isEmpty()) return showError("Indica o endereço do servidor (ex.: api.meudominio.pt)")
        val u = user.text.toString().trim()
        val p = pass.text.toString()
        if (withLogin && (u.isEmpty() || p.isEmpty())) return showError("Indica o utilizador e a palavra-passe")
        (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(pass.windowToken, 0)

        status.visibility = View.GONE
        busy.visibility = View.VISIBLE
        btnLogin.isEnabled = false
        lifecycleScope.launch {
            try {
                val cfg = Api.call("/config", baseUrl = base, auth = false) as? JSONObject ?: JSONObject()
                if (withLogin) {
                    val body = JSONObject().put("username", u).put("password", p).put("remember", true)
                        .put("device", Api.deviceJson("android"))
                    val r = Api.call("/auth/login", "POST", body, baseUrl = base, auth = false) as? JSONObject
                        ?: throw ApiException(0, "Resposta inválida do servidor")
                    Api.prefs.token = r.getString("token")
                    Api.prefs.userName = r.optJSONObject("user")?.let { it.s("display_name") ?: it.s("username") } ?: u
                    if (r.optBoolean("pending")) {
                        // dispositivo novo: o administrador tem de aprovar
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
                startActivity(Intent(this@LoginActivity, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
                finish()
            } catch (e: Exception) {
                showError(e.message ?: "Erro")
            } finally {
                busy.visibility = View.GONE
                btnLogin.isEnabled = true
            }
        }
    }

    private fun showError(msg: String) {
        status.text = msg
        status.visibility = View.VISIBLE
    }

    /** à espera que o administrador aprove este aparelho (verifica de 5 em 5 s e entra sozinho) */
    private fun waitApproval() {
        status.text = "À espera de aprovação do administrador…\nEste aparelho é novo nesta conta. Assim que for aprovado, entras sozinho."
        status.visibility = View.VISIBLE
        busy.visibility = View.VISIBLE
        btnLogin.isEnabled = false
        findViewById<TextView>(R.id.btnLogout).apply {
            visibility = View.VISIBLE
            text = "Cancelar e sair"
        }
        pollJob?.cancel()
        pollJob = lifecycleScope.launch {
            while (true) {
                delay(5000)
                try {
                    Api.call("/auth/me")
                    startActivity(Intent(this@LoginActivity, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
                    finish()
                    return@launch
                } catch (e: ApiException) {
                    if (!e.pending) {
                        busy.visibility = View.GONE
                        btnLogin.isEnabled = true
                        showError(e.message ?: "Erro")
                        return@launch
                    }
                } catch (_: Exception) { }
            }
        }
    }
}

/* ---------------- pesquisa ---------------- */

class SearchActivity : AppCompatActivity() {
    private lateinit var query: EditText
    private lateinit var list: RecyclerView
    private lateinit var title: TextView
    private lateinit var status: TextView
    private lateinit var clear: View
    private val suggestions = SearchRowAdapter({ Preview.show(this, it) }, { Preview.play(this, it) })
    private val results by lazy { PosterAdapter({ Preview.show(this, it) }, columns = 3) }
    private var job: Job? = null
    private var recommended: List<Card> = emptyList()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_search)
        query = findViewById(R.id.query)
        list = findViewById(R.id.list)
        title = findViewById(R.id.sectionTitle)
        status = findViewById(R.id.status)
        clear = findViewById(R.id.btnClear)
        findViewById<View>(R.id.btnBack).setOnClickListener { finish() }
        clear.setOnClickListener { query.setText("") }

        query.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
            override fun afterTextChanged(s: Editable?) {
                clear.visibility = if (s.isNullOrEmpty()) View.GONE else View.VISIBLE
                search(s?.toString().orEmpty())
            }
        })
        query.setOnEditorActionListener { _, a, _ ->
            if (a == EditorInfo.IME_ACTION_SEARCH) {
                (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(query.windowToken, 0)
                true
            } else false
        }
        showSuggestions()
        lifecycleScope.launch {
            try {
                val home = Api.obj("/home")
                val rows = home.optJSONArray("rows")?.objects() ?: emptyList()
                val pick = rows.firstOrNull { it.s("key") == "top" } ?: rows.firstOrNull()
                recommended = (rows.firstOrNull { it.s("key") == "top" }?.let { Card.list(it.optJSONArray("items") ?: org.json.JSONArray()) } ?: emptyList()) +
                    (rows.firstOrNull { it.s("key") == "recent" }?.let { Card.list(it.optJSONArray("items") ?: org.json.JSONArray()) } ?: emptyList())
                if (recommended.isEmpty() && pick != null) recommended = Card.list(pick.optJSONArray("items") ?: org.json.JSONArray())
                recommended = recommended.distinctBy { it.key }.take(30)
                if (query.text.isNullOrBlank()) showSuggestions()
            } catch (e: Exception) { fail(e, status) }
        }
    }

    private fun showSuggestions() {
        title.text = "Séries e filmes recomendados"
        status.visibility = View.GONE
        list.layoutManager = LinearLayoutManager(this)
        list.adapter = suggestions
        suggestions.items = recommended
    }

    private fun search(q: String) {
        job?.cancel()
        val text = q.trim()
        if (text.isEmpty()) { showSuggestions(); return }
        job = lifecycleScope.launch {
            delay(350)
            try {
                val items = Card.list(Api.arr("/search?q=${Api.enc(text)}"))
                title.text = "Séries e filmes"
                if (list.adapter !== results) {
                    list.layoutManager = GridLayoutManager(this@SearchActivity, 3)
                    list.adapter = results
                }
                results.items = items
                status.text = "Não encontrámos nada para \"$text\".\nExperimenta outro título ou género."
                status.visibility = if (items.isEmpty()) View.VISIBLE else View.GONE
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                fail(e, status)
            }
        }
    }
}

/* ---------------- grelha (categorias) ---------------- */

class GridActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_grid)
        findViewById<TextView>(R.id.gTitle).text = intent.getStringExtra("title") ?: ""
        findViewById<View>(R.id.btnBack).setOnClickListener { finish() }
        val grid = findViewById<RecyclerView>(R.id.grid)
        val loading = findViewById<View>(R.id.loading)
        val status = findViewById<TextView>(R.id.status)
        val adapter = PosterAdapter({ Preview.show(this, it) }, columns = 3)
        grid.layoutManager = GridLayoutManager(this, 3)
        grid.adapter = adapter
        val paths = intent.getStringArrayListExtra("paths") ?: arrayListOf()
        lifecycleScope.launch {
            try {
                val items = paths.flatMap { Card.list(Api.arr(it)) }.distinctBy { it.key }
                adapter.items = items
                if (items.isEmpty()) { status.text = "Nada nesta categoria"; status.visibility = View.VISIBLE }
            } catch (e: Exception) {
                fail(e, status)
            } finally {
                loading.visibility = View.GONE
            }
        }
    }
}
