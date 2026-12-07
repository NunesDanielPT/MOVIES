package pt.moviesflix.app

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.view.View
import android.widget.ProgressBar
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import com.bumptech.glide.Glide
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.widget.PopupMenu
import androidx.core.graphics.ColorUtils
import androidx.core.widget.NestedScrollView
import androidx.lifecycle.lifecycleScope
import androidx.palette.graphics.Palette
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import org.json.JSONArray
import pt.moviesflix.core.*

/**
 * Ecrã principal. Com o extra "filter" ("series" | "movies") funciona como página própria
 * (voltar + título ao centro + categorias), como as páginas Séries / Filmes das apps de streaming.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var topTint: View
    private lateinit var topBar: View
    private lateinit var barHome: View
    private lateinit var barPage: View
    private lateinit var chipsBar: View
    private lateinit var homeList: RecyclerView
    private lateinit var newsList: RecyclerView
    private lateinit var myPage: NestedScrollView
    private lateinit var loading: ProgressBar
    private lateinit var status: TextView
    private lateinit var chipSeries: TextView
    private lateinit var chipMovies: TextView
    private lateinit var chipCats: TextView
    private lateinit var chipList: TextView
    private lateinit var navs: Map<String, View>

    private val homeAdapter by lazy {
        HomeAdapter(
            onOpen = { Preview.show(this, it) },
            onPlay = { playCard(it) },
            onHeroList = { c, b -> toggleList(c) { HomeAdapter.updateListButton(b, it) } },
            onContinueMore = { c, v -> continueMenu(c, v) },
            onHeroBitmap = { tintFrom(it) },
            onRequest = { if (Api.prefs.loggedIn) RequestDialog.open(this) else Nav.login(this) },
        )
    }
    private val newsAdapter by lazy {
        NewsAdapter(onOpen = { Preview.show(this, it) }, onToggle = { c, icon ->
            toggleList(c) { icon.setImageResource(if (it) R.drawable.ic_check else R.drawable.ic_add) }
        })
    }
    private val myContinue by lazy { ContinueAdapter({ playCard(it) }, { Preview.show(this, it) }, { c, v -> continueMenu(c, v) }) }
    private val myList by lazy { PosterAdapter({ Preview.show(this, it) }) }

    private var tab = "home"
    private var filter: String? = null      // null | "series" | "movies" (fixo nesta página)
    private var allCards: List<Card> = emptyList()
    private var recent: List<Card> = emptyList()
    private var loadJob: Job? = null
    private var tintColor = 0xFF3A2A22.toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Api.prefs.server.isBlank()) {
            startActivity(Intent(this, LoginActivity::class.java)); finish(); return
        }
        setContentView(R.layout.activity_main)
        filter = intent.getStringExtra("filter")

        topTint = findViewById(R.id.topTint)
        topBar = findViewById(R.id.topBar)
        barHome = findViewById(R.id.barHome)
        barPage = findViewById(R.id.barPage)
        chipsBar = findViewById(R.id.chipsBar)
        homeList = findViewById(R.id.homeList)
        newsList = findViewById(R.id.newsList)
        myPage = findViewById(R.id.myPage)
        loading = findViewById(R.id.loading)
        status = findViewById(R.id.status)
        chipSeries = findViewById(R.id.chipSeries)
        chipMovies = findViewById(R.id.chipMovies)
        chipCats = findViewById(R.id.chipCats)
        chipList = findViewById(R.id.chipList)
        findViewById<TextView>(R.id.logoM).redGradient()
        applyTint()

        homeList.layoutManager = LinearLayoutManager(this)
        homeList.adapter = homeAdapter
        homeList.itemAnimator = null
        homeList.addOnScrollListener(object : RecyclerView.OnScrollListener() {
            override fun onScrolled(rv: RecyclerView, dx: Int, dy: Int) = onHomeScroll()
        })
        newsList.layoutManager = LinearLayoutManager(this)
        newsList.adapter = newsAdapter

        findViewById<RecyclerView>(R.id.myContinue).apply {
            layoutManager = LinearLayoutManager(this@MainActivity, RecyclerView.HORIZONTAL, false)
            adapter = myContinue
        }
        findViewById<RecyclerView>(R.id.myList).apply {
            layoutManager = LinearLayoutManager(this@MainActivity, RecyclerView.HORIZONTAL, false)
            adapter = myList
        }

        // página Séries / Filmes
        val page = filter
        if (page != null) {
            barHome.visibility = View.GONE
            barPage.visibility = View.VISIBLE
            findViewById<TextView>(R.id.pageTitleCenter).text = if (page == "series") "Séries" else "Filmes"
            chipSeries.visibility = View.GONE
            chipMovies.visibility = View.GONE
            chipList.visibility = View.GONE
            chipCats.text = "Todas as categorias"
        }
        findViewById<View>(R.id.btnBack).setOnClickListener { finish() }

        navs = mapOf(
            "home" to findViewById(R.id.navHome),
            "news" to findViewById(R.id.navNews),
            "my" to findViewById(R.id.navMy),
        )
        navs.forEach { (t, v) -> v.setOnClickListener { onNav(t) } }
        findViewById<View>(R.id.navSearch).setOnClickListener { openSearch() }
        applyAvatar()
        if (Api.prefs.loggedIn) lifecycleScope.launch {
            // nome e cor do perfil atualizados (podem ter mudado no site)
            try {
                Api.rememberUser(Api.obj("/auth/me"))
                applyAvatar()
            } catch (_: Exception) { }
        }

        findViewById<View>(R.id.btnSearch).setOnClickListener { openSearch() }
        findViewById<View>(R.id.btnSearch2).setOnClickListener { openSearch() }
        chipSeries.setOnClickListener { openPage("series") }
        chipMovies.setOnClickListener { openPage("movies") }
        chipCats.setOnClickListener { categories() }
        chipList.setOnClickListener {
            if (Api.prefs.loggedIn) Nav.grid(this, "A minha lista", listOf("/me/list")) else Nav.login(this)
        }

        findViewById<View>(R.id.rowServer).setOnClickListener { Nav.login(this) }
        findViewById<View>(R.id.rowSubs).setOnClickListener { SubtitleSettingsActivity.open(this) }
        findViewById<View>(R.id.rowUpdate).setOnClickListener { Updater.checkNow(this, "mobile-latest", BuildConfig.VERSION_CODE) }
        findViewById<View>(R.id.rowAccount).setOnClickListener {
            AccountDialogs.open(this) { applyAvatar(); loadMy() }
        }
        findViewById<View>(R.id.btnMyLogin).setOnClickListener { Nav.login(this) }
        findViewById<View>(R.id.rowLogout).setOnClickListener {
            Api.logout()
            startActivity(Intent(this, LoginActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        }
        findViewById<TextView>(R.id.myVersion).text = "MOVIESFLIX v${BuildConfig.VERSION_NAME}"

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (tab != "home") showTab("home") else finish()
            }
        })

        showTab(if (filter == null) intent.getStringExtra("tab") ?: "home" else "home")
        if (filter == null) Updater.checkOnStart(this, "mobile-latest", BuildConfig.VERSION_CODE)
    }

    override fun onResume() {
        super.onResume()
        if (filter == null) pendingTab?.let { pendingTab = null; showTab(it) }
    }

    companion object {
        /** separador pedido a partir de uma página Séries/Filmes */
        var pendingTab: String? = null
    }

    override fun onRestart() {
        super.onRestart()
        // ao voltar do player, atualiza "Continuar a ver" / lista
        when (tab) {
            "home" -> loadHome(keepScroll = true)
            "my" -> loadMy()
        }
    }

    /* ---------------- navegação ---------------- */

    private fun openSearch() = startActivity(Intent(this, SearchActivity::class.java))

    private fun openPage(type: String) {
        startActivity(Intent(this, MainActivity::class.java).putExtra("filter", type))
    }

    private fun onNav(t: String) {
        if (filter != null) {
            // numa página Séries/Filmes a barra de baixo volta ao ecrã principal
            pendingTab = t
            finish()
            return
        }
        if (t == tab && t == "home") homeList.smoothScrollToPosition(0) else showTab(t)
    }

    private fun showTab(t: String) {
        tab = t
        navs.forEach { (k, v) -> v.isSelected = k == t }
        homeList.visibility = if (t == "home") View.VISIBLE else View.GONE
        newsList.visibility = if (t == "news") View.VISIBLE else View.GONE
        myPage.visibility = if (t == "my") View.VISIBLE else View.GONE
        chipsBar.visibility = if (t == "home") View.VISIBLE else View.GONE
        status.visibility = View.GONE
        val title = findViewById<TextView>(R.id.pageTitle)
        when (t) {
            "home" -> {
                title.text = "Início"
                if (homeAdapter.items.isEmpty()) loadHome() else onHomeScroll()
            }
            "news" -> {
                title.text = "Novidades"
                topTint.translationY = 0f
                topBar.setBackgroundColor(Color.TRANSPARENT)
                loadNews()
            }
            "my" -> {
                title.text = "O meu MOVIESFLIX"
                topTint.translationY = 0f
                topBar.setBackgroundColor(Color.TRANSPARENT)
                loadMy()
            }
        }
    }

    /* ---------------- fundo com a cor do cartaz ---------------- */

    private fun applyTint() {
        topTint.background = GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            intArrayOf(
                tintColor,
                ColorUtils.blendARGB(tintColor, Color.BLACK, 0.45f),
                ColorUtils.blendARGB(tintColor, Color.BLACK, 0.85f),
                Color.BLACK,
            ),
        )
    }

    private fun onHomeScroll() {
        if (tab != "home") return
        val y = homeList.computeVerticalScrollOffset()
        topTint.translationY = -(y * 0.6f)
        val a = (y / dp(160).toFloat()).coerceIn(0f, 1f)
        topBar.setBackgroundColor(ColorUtils.setAlphaComponent(ColorUtils.blendARGB(tintColor, Color.BLACK, 0.35f), (a * 245).toInt()))
    }

    private fun tintFrom(b: Bitmap) {
        Palette.from(b).maximumColorCount(16).generate { p ->
            val fallback = 0xFF3A2A22.toInt()
            val base = p?.getMutedColor(p.getDarkVibrantColor(p.getDarkMutedColor(fallback))) ?: fallback
            // tom suave e escuro
            val hsl = FloatArray(3)
            ColorUtils.colorToHSL(base, hsl)
            hsl[1] = hsl[1].coerceAtMost(0.45f)
            hsl[2] = hsl[2].coerceIn(0.16f, 0.26f)
            tintColor = ColorUtils.HSLToColor(hsl)
            applyTint()
            onHomeScroll()
        }
    }

    /* ---------------- início ---------------- */

    private fun startLoading() {
        loadJob?.cancel()
        status.visibility = View.GONE
        loading.visibility = View.VISIBLE
    }

    private fun loadHome(keepScroll: Boolean = false) {
        startLoading()
        val state = if (keepScroll) homeList.layoutManager?.onSaveInstanceState() else null
        loadJob = lifecycleScope.launch {
            try {
                Store.refreshList()
                val page = filter
                val items = if (page == null) buildHome() else buildFiltered(page)
                homeAdapter.items = items
                if (state != null) homeList.layoutManager?.onRestoreInstanceState(state)
                if (items.isEmpty()) { status.text = "Ainda não há nada no catálogo"; status.visibility = View.VISIBLE }
                homeList.post { onHomeScroll() }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                fail(e, status)
            } finally {
                loading.visibility = View.GONE
            }
        }
    }

    private fun rowsOf(home: org.json.JSONObject): List<Row> =
        (home.optJSONArray("rows")?.objects() ?: emptyList()).map { r ->
            Row(r.s("title") ?: "", Card.list(r.optJSONArray("items") ?: JSONArray()), r.s("key") ?: "", r.bool("ranked"))
        }.filter { it.items.isNotEmpty() }

    private suspend fun buildHome(): List<HomeItem> {
        val home = Api.obj("/home")
        val out = mutableListOf<HomeItem>()
        val heroes = Card.list(home.optJSONArray("hero") ?: JSONArray())
        val rows = rowsOf(home)
        allCards = rows.flatMap { it.items }.distinctBy { it.key }
        recent = rows.firstOrNull { it.key == "recent" }?.items ?: emptyList()
        Badges.top = rows.filter { it.ranked }.flatMap { it.items.take(10) }.map { it.key }.toSet()

        val hero = heroes.filter { it.imageId != null }.randomOrNull() ?: allCards.firstOrNull { it.imageId != null }
        if (hero != null) out += HomeItem.Hero(hero)

        // "Bem-vindo, Nome" (o servidor só manda isto com sessão iniciada)
        home.optJSONObject("welcome")?.let { w ->
            val name = w.s("name") ?: Api.prefs.userName ?: ""
            val g = (w.optJSONArray("topGenres")?.let { a -> (0 until a.length()).map { a.optString(it) } } ?: emptyList()).filter { it.isNotBlank() }
            val likes = when (g.size) {
                0 -> "Vê o que acabou de chegar e as sugestões para ti. Quanto mais vires, melhores ficam."
                1 -> "Pelo que tens visto, gostas de ${g[0]} — tens sugestões a pensar nisso."
                else -> "Pelo que tens visto, gostas de ${g.dropLast(1).joinToString(", ")} e ${g.last()} — tens sugestões a pensar nisso."
            }
            out += HomeItem.Welcome("Bem-vindo, $name", likes)
        }

        if (Api.prefs.loggedIn) {
            try {
                val cont = Card.list(Api.arr("/me/continue"))
                if (cont.isNotEmpty()) out += HomeItem.RowItem(Row("Continuar a ver como ${Api.prefs.userName ?: "tu"}", cont), HomeItem.CONTINUE)
                val mine = Card.list(Api.arr("/me/list"))
                if (mine.isNotEmpty()) out += HomeItem.RowItem(Row("A minha lista", mine), HomeItem.NORMAL)
            } catch (e: ApiException) {
                if (e.code == 401 || e.pending) throw e
            }
        }
        val news = recent.filter { it.imageId != null }.take(12).ifEmpty { recent.take(12) }
        rows.forEachIndexed { i, r ->
            if (r.ranked) out += HomeItem.RowItem(r.copy(title = "Top 10 no MOVIESFLIX hoje"), HomeItem.TOP10)
            else out += HomeItem.RowItem(r, HomeItem.NORMAL)
            // depois da 2.ª linha, o destaque das novidades
            if (i == 1 && news.isNotEmpty()) out += HomeItem.Feature("Novidades no MOVIESFLIX", news)
        }
        if (rows.size < 2 && news.isNotEmpty()) out += HomeItem.Feature("Novidades no MOVIESFLIX", news)
        return out
    }

    private suspend fun buildFiltered(type: String): List<HomeItem> {
        val list = Card.list(Api.arr("/browse?type=$type&sort=recent"))
        allCards = list
        val isSeries = type == "series"
        val label = if (isSeries) "Séries" else "Filmes"
        val out = mutableListOf<HomeItem>()
        val top = list.filter { JSONObjectHits.of(it) > 0 }.sortedByDescending { JSONObjectHits.of(it) }.take(10)
        Badges.top = top.map { it.key }.toSet()
        list.take(15).filter { it.imageId != null }.randomOrNull()?.let { out += HomeItem.Hero(it) }
        if (list.isEmpty()) return out
        out += HomeItem.RowItem(Row("Melhores sugestões para si hoje", list.filter { it.imageId != null }.shuffled().take(20)), HomeItem.NORMAL)
        if (top.size >= 3) out += HomeItem.RowItem(Row("Top 10 de $label hoje", top), HomeItem.TOP10)
        out += HomeItem.RowItem(Row(if (isSeries) "Séries adicionadas recentemente" else "Filmes adicionados recentemente", list.take(24)), HomeItem.NORMAL)
        val feature = list.filter { it.imageId != null }.take(10)
        if (feature.isNotEmpty()) out += HomeItem.Feature(if (isSeries) "Novidades em séries" else "Novidades em filmes", feature)
        if (!isSeries) {
            val rated = list.filter { it.rating != null }.sortedByDescending { it.rating?.substringBefore('/')?.toDoubleOrNull() ?: 0.0 }.take(24)
            if (rated.size >= 4) out += HomeItem.RowItem(Row("Aclamados pela crítica", rated), HomeItem.NORMAL)
        }
        list.groupBy { it.genre?.split(',')?.firstOrNull()?.trim().orEmpty() }
            .filterKeys { it.isNotEmpty() }
            .filterValues { it.size >= 3 }
            .entries.sortedByDescending { it.value.size }
            .take(12)
            .forEach { (g, items) -> out += HomeItem.RowItem(Row(g, items.take(30)), HomeItem.NORMAL) }
        return out
    }

    /** menu translúcido de categorias */
    private fun categories() {
        val genres = allCards.flatMap { c -> c.genre?.split(',')?.map { it.trim() } ?: emptyList() }
            .filter { it.isNotEmpty() }.distinct().sortedWith(String.CASE_INSENSITIVE_ORDER)
        val page = filter
        val head = if (page == null) listOf("Séries", "Filmes", "A minha lista") else emptyList()
        val items = head + genres
        if (items.isEmpty()) {
            toast("Ainda não há categorias")
            return
        }
        GlassMenu.show(this, items) { i ->
            if (page == null && i < head.size) {
                when (i) {
                    0 -> openPage("series")
                    1 -> openPage("movies")
                    else -> if (Api.prefs.loggedIn) Nav.grid(this, "A minha lista", listOf("/me/list")) else Nav.login(this)
                }
            } else {
                val name = items[i]
                val g = Api.enc(name)
                val paths = when (page) {
                    "series" -> listOf("/browse?type=series&genre=$g")
                    "movies" -> listOf("/browse?type=movies&genre=$g")
                    else -> listOf("/browse?type=movies&genre=$g", "/browse?type=series&genre=$g")
                }
                Nav.grid(this, name, paths)
            }
        }
    }

    /* ---------------- novidades ---------------- */

    private fun loadNews() {
        startLoading()
        loadJob = lifecycleScope.launch {
            try {
                if (recent.isEmpty()) {
                    recent = rowsOf(Api.obj("/home")).firstOrNull { it.key == "recent" }?.items ?: emptyList()
                }
                newsAdapter.items = recent
                if (recent.isEmpty()) { status.text = "Sem novidades por agora"; status.visibility = View.VISIBLE }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                fail(e, status)
            } finally {
                loading.visibility = View.GONE
            }
        }
    }

    /* ---------------- o meu ---------------- */

    /** inicial + cor do perfil nos dois avatares */
    private fun applyAvatar() {
        val initial = (Api.prefs.userName ?: "?").trim().take(1).uppercase()
        // menu de baixo: o nome do utilizador (em vez de "O meu MOVIESFLIX")
        findViewById<TextView>(R.id.navMyLabel)?.text = Api.prefs.userName?.trim()?.takeIf { it.isNotEmpty() }
            ?.let { if (Api.prefs.loggedIn) it else null } ?: "Convidado"
        val color = try { Api.prefs.userColor?.let { Color.parseColor(it) } } catch (_: Exception) { null }
        val photo = if (Api.prefs.loggedIn) Api.avatarUrl() else null
        val radius = (6f * resources.displayMetrics.density).toInt()
        listOf(R.id.navAvatar, R.id.avatar).forEach { id ->
            val v = findViewById<TextView>(id) ?: return@forEach
            v.text = initial
            v.background = GradientDrawable().apply {
                cornerRadius = radius.toFloat()
                setColor(color ?: Color.parseColor("#E50914"))
            }
            // fotografia de perfil por cima da cor (se existir)
            if (photo != null) {
                Glide.with(this).load(photo)
                    .transform(com.bumptech.glide.load.resource.bitmap.CenterCrop(), com.bumptech.glide.load.resource.bitmap.RoundedCorners(radius))
                    .into(object : com.bumptech.glide.request.target.CustomTarget<android.graphics.drawable.Drawable>() {
                        override fun onResourceReady(res: android.graphics.drawable.Drawable, t: com.bumptech.glide.request.transition.Transition<in android.graphics.drawable.Drawable>?) {
                            v.background = res
                            v.text = ""
                        }
                        override fun onLoadCleared(placeholder: android.graphics.drawable.Drawable?) { }
                    })
            }
        }
    }

    /* ---------- fotografia de perfil: escolher da galeria, cortar ao centro (256 px) e enviar ---------- */

    private val pickPhoto = registerForActivityResult(androidx.activity.result.contract.ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) uploadPhoto(uri)
    }

    fun choosePhoto() = pickPhoto.launch("image/*")

    private fun uploadPhoto(uri: android.net.Uri) = lifecycleScope.launch {
        try {
            val dataUri = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) { Avatars.squareJpeg(this@MainActivity, uri) }
            val u = Api.call("/auth/me/avatar", "PUT", org.json.JSONObject().put("image", dataUri)) as? org.json.JSONObject
            Api.rememberUser(u)
            applyAvatar()
            toast("Fotografia atualizada")
        } catch (e: Exception) { fail(e) }
    }

    fun removePhoto() = lifecycleScope.launch {
        try {
            val u = Api.call("/auth/me/avatar", "DELETE") as? org.json.JSONObject
            Api.rememberUser(u)
            applyAvatar()
            toast("Fotografia removida")
        } catch (e: Exception) { fail(e) }
    }

    private fun loadMy() {
        val logged = Api.prefs.loggedIn
        findViewById<TextView>(R.id.userName).text = Api.prefs.userName ?: "Convidado"
        findViewById<TextView>(R.id.serverLabel).text = Api.base()
        findViewById<View>(R.id.btnMyLogin).visibility = if (logged) View.GONE else View.VISIBLE
        findViewById<View>(R.id.rowLogout).visibility = if (logged) View.VISIBLE else View.GONE
        findViewById<View>(R.id.rowAccount).visibility = if (logged) View.VISIBLE else View.GONE
        val contTitle = findViewById<View>(R.id.myContinueTitle)
        val contList = findViewById<View>(R.id.myContinue)
        val listTitle = findViewById<View>(R.id.myListTitle)
        val listView = findViewById<View>(R.id.myList)
        val empty = findViewById<View>(R.id.myEmpty)
        if (!logged) {
            listOf(contTitle, contList, listTitle, listView, empty).forEach { it.visibility = View.GONE }
            return
        }
        startLoading()
        loadJob = lifecycleScope.launch {
            try {
                val cont = Card.list(Api.arr("/me/continue"))
                val mine = Card.list(Api.arr("/me/list"))
                Store.listKeys = mine.map { it.key }.toSet()
                myContinue.items = cont
                myList.items = mine
                contTitle.visibility = if (cont.isEmpty()) View.GONE else View.VISIBLE
                contList.visibility = contTitle.visibility
                listTitle.visibility = if (mine.isEmpty()) View.GONE else View.VISIBLE
                listView.visibility = listTitle.visibility
                empty.visibility = if (cont.isEmpty() && mine.isEmpty()) View.VISIBLE else View.GONE
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                fail(e)
            } finally {
                loading.visibility = View.GONE
            }
        }
    }

    /* ---------------- ações ---------------- */

    private fun playCard(c: Card) {
        val id = c.id
        if (c.isEpisode && id != null) Nav.play(this, id, resume = true)
        else Preview.play(this, c)
    }

    private fun toggleList(c: Card, done: (Boolean) -> Unit) {
        lifecycleScope.launch {
            try {
                val inList = Store.toggle(c.key)
                done(inList)
                toast(if (inList) "Adicionado à tua lista" else "Removido da tua lista")
            } catch (e: Exception) { fail(e) }
        }
    }

    private fun continueMenu(c: Card, anchor: View) {
        val m = PopupMenu(this, anchor)
        m.menu.add(0, 1, 0, "Informações")
        m.menu.add(0, 2, 1, "Remover de Continuar a ver")
        m.setOnMenuItemClickListener {
            when (it.itemId) {
                1 -> Preview.show(this, if (c.isEpisode) c.copy(kind = "series", key = "s:${c.seriesKey}", title = c.seriesKey ?: c.title) else c)
                2 -> lifecycleScope.launch {
                    try {
                        val id = c.id ?: return@launch
                        Api.call("/me/continue/${Api.enc(id)}", "DELETE")
                        if (tab == "my") loadMy() else loadHome(keepScroll = true)
                    } catch (e: Exception) { fail(e) }
                }
            }
            true
        }
        m.show()
    }
}

/** número de visualizações guardado no JSON do cartão */
object JSONObjectHits {
    fun of(c: Card): Int = try { org.json.JSONObject(c.json).n("hits") } catch (e: Exception) { 0 }
}
