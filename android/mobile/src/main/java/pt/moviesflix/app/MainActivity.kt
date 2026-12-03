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
import androidx.appcompat.app.AlertDialog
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
import pt.moviesflix.core.*

class MainActivity : AppCompatActivity() {

    private lateinit var topTint: View
    private lateinit var topBar: View
    private lateinit var chipsBar: View
    private lateinit var pageTitle: TextView
    private lateinit var homeList: RecyclerView
    private lateinit var newsList: RecyclerView
    private lateinit var myPage: NestedScrollView
    private lateinit var loading: ProgressBar
    private lateinit var status: TextView
    private lateinit var chipClear: View
    private lateinit var chipSeries: TextView
    private lateinit var chipMovies: TextView
    private lateinit var chipCats: TextView
    private lateinit var navs: Map<String, View>

    private val homeAdapter by lazy {
        HomeAdapter(
            onOpen = { Preview.show(this, it) },
            onPlay = { playCard(it) },
            onHeroList = { c, b -> toggleList(c) { HomeAdapter.updateListButton(b, it) } },
            onContinueMore = { c, v -> continueMenu(c, v) },
            onHeroBitmap = { tintFrom(it) },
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
    private var filter: String? = null      // null | "series" | "movies"
    private var allCards: List<Card> = emptyList()
    private var recent: List<Card> = emptyList()
    private var loadJob: Job? = null
    private var tintColor = 0xFF2A2A2A.toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Api.prefs.server.isBlank()) {
            startActivity(Intent(this, LoginActivity::class.java)); finish(); return
        }
        setContentView(R.layout.activity_main)

        topTint = findViewById(R.id.topTint)
        topBar = findViewById(R.id.topBar)
        chipsBar = findViewById(R.id.chipsBar)
        pageTitle = findViewById(R.id.pageTitle)
        homeList = findViewById(R.id.homeList)
        newsList = findViewById(R.id.newsList)
        myPage = findViewById(R.id.myPage)
        loading = findViewById(R.id.loading)
        status = findViewById(R.id.status)
        chipClear = findViewById(R.id.chipClear)
        chipSeries = findViewById(R.id.chipSeries)
        chipMovies = findViewById(R.id.chipMovies)
        chipCats = findViewById(R.id.chipCats)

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

        navs = mapOf("home" to findViewById(R.id.navHome), "news" to findViewById(R.id.navNews), "my" to findViewById(R.id.navMy))
        navs.forEach { (t, v) -> v.setOnClickListener { if (t == tab && t == "home") homeList.smoothScrollToPosition(0) else showTab(t) } }
        val initial = (Api.prefs.userName ?: "?").trim().take(1).uppercase()
        findViewById<TextView>(R.id.navAvatar).text = initial
        findViewById<TextView>(R.id.avatar).text = initial

        findViewById<View>(R.id.btnSearch).setOnClickListener { startActivity(Intent(this, SearchActivity::class.java)) }
        chipSeries.setOnClickListener { setFilter(if (filter == "series") null else "series") }
        chipMovies.setOnClickListener { setFilter(if (filter == "movies") null else "movies") }
        chipClear.setOnClickListener { setFilter(null) }
        chipCats.setOnClickListener { categories() }

        findViewById<View>(R.id.rowServer).setOnClickListener { Nav.login(this) }
        findViewById<View>(R.id.btnMyLogin).setOnClickListener { Nav.login(this) }
        findViewById<View>(R.id.rowLogout).setOnClickListener {
            Api.prefs.token = null
            Api.prefs.userName = null
            startActivity(Intent(this, LoginActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        }
        findViewById<TextView>(R.id.myVersion).text = "MOVIESFLIX v${BuildConfig.VERSION_NAME}"

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    tab != "home" -> showTab("home")
                    filter != null -> setFilter(null)
                    else -> finish()
                }
            }
        })

        showTab("home")
    }

    override fun onRestart() {
        super.onRestart()
        // ao voltar do player, atualiza "Continuar a ver" / lista
        when (tab) {
            "home" -> if (filter == null) loadHome(keepScroll = true)
            "my" -> loadMy()
        }
    }

    /* ---------------- separadores ---------------- */

    private fun showTab(t: String) {
        tab = t
        navs.forEach { (k, v) -> v.isSelected = k == t }
        homeList.visibility = if (t == "home") View.VISIBLE else View.GONE
        newsList.visibility = if (t == "news") View.VISIBLE else View.GONE
        myPage.visibility = if (t == "my") View.VISIBLE else View.GONE
        chipsBar.visibility = if (t == "home") View.VISIBLE else View.GONE
        topTint.visibility = if (t == "home") View.VISIBLE else View.GONE
        status.visibility = View.GONE
        when (t) {
            "home" -> {
                pageTitle.text = Api.prefs.userName?.let { "Para $it" } ?: "Início"
                if (homeAdapter.items.isEmpty()) loadHome() else onHomeScroll()
            }
            "news" -> {
                pageTitle.text = "Novidades"
                topBar.setBackgroundColor(Color.BLACK)
                loadNews()
            }
            "my" -> {
                pageTitle.text = "O meu MOVIESFLIX"
                topBar.setBackgroundColor(Color.BLACK)
                loadMy()
            }
        }
    }

    private fun onHomeScroll() {
        if (tab != "home") return
        val y = homeList.computeVerticalScrollOffset()
        topTint.translationY = -y.toFloat()
        val a = (y / dp(220).toFloat()).coerceIn(0f, 1f)
        topBar.setBackgroundColor(ColorUtils.setAlphaComponent(ColorUtils.blendARGB(tintColor, Color.BLACK, 0.55f), (a * 235).toInt()))
    }

    private fun tintFrom(b: Bitmap) {
        Palette.from(b).maximumColorCount(12).generate { p ->
            val base = p?.getDarkVibrantColor(p.getDarkMutedColor(p.getMutedColor(0xFF2A2A2A.toInt()))) ?: 0xFF2A2A2A.toInt()
            tintColor = ColorUtils.blendARGB(base, Color.BLACK, 0.15f)
            topTint.background = GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                intArrayOf(tintColor, ColorUtils.blendARGB(tintColor, Color.BLACK, 0.6f), Color.BLACK),
            )
            onHomeScroll()
        }
    }

    /* ---------------- início ---------------- */

    private fun setFilter(f: String?) {
        filter = f
        chipClear.visibility = if (f != null) View.VISIBLE else View.GONE
        chipSeries.isSelected = f == "series"
        chipMovies.isSelected = f == "movies"
        chipSeries.visibility = if (f == null || f == "series") View.VISIBLE else View.GONE
        chipMovies.visibility = if (f == null || f == "movies") View.VISIBLE else View.GONE
        chipCats.text = if (f == null) "Categorias" else "Todas as categorias"
        homeList.scrollToPosition(0)
        loadHome()
    }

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
                val items = if (filter == null) buildHome() else buildFiltered(filter!!)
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

    private suspend fun buildHome(): List<HomeItem> {
        val home = Api.obj("/home")
        val out = mutableListOf<HomeItem>()
        val heroes = Card.list(home.optJSONArray("hero") ?: org.json.JSONArray())
        val rows = (home.optJSONArray("rows")?.objects() ?: emptyList()).map { r ->
            Row(r.s("title") ?: "", Card.list(r.optJSONArray("items") ?: org.json.JSONArray()), r.s("key") ?: "", r.bool("ranked"))
        }.filter { it.items.isNotEmpty() }
        allCards = rows.flatMap { it.items }.distinctBy { it.key }
        recent = rows.firstOrNull { it.key == "recent" }?.items ?: emptyList()

        val hero = heroes.randomOrNull() ?: allCards.firstOrNull { it.imageId != null }
        if (hero != null) out += HomeItem.Hero(hero)

        if (Api.prefs.loggedIn) {
            try {
                val cont = Card.list(Api.arr("/me/continue"))
                if (cont.isNotEmpty()) out += HomeItem.RowItem(Row("Continuar a ver como ${Api.prefs.userName ?: "tu"}", cont), HomeItem.CONTINUE)
                val mine = Card.list(Api.arr("/me/list"))
                if (mine.isNotEmpty()) out += HomeItem.RowItem(Row("A minha lista", mine), HomeItem.NORMAL)
            } catch (e: ApiException) {
                if (e.code == 401) throw e
            }
        }
        rows.forEach { r ->
            val type = if (r.ranked) HomeItem.TOP10 else HomeItem.NORMAL
            val title = if (r.ranked) "Top 10 no MOVIESFLIX hoje" else r.title
            out += HomeItem.RowItem(r.copy(title = title), type)
        }
        return out
    }

    private suspend fun buildFiltered(type: String): List<HomeItem> {
        val list = Card.list(Api.arr("/browse?type=$type&sort=recent"))
        allCards = list
        val label = if (type == "series") "Séries" else "Filmes"
        val out = mutableListOf<HomeItem>()
        list.take(12).filter { it.imageId != null }.randomOrNull()?.let { out += HomeItem.Hero(it) }
        if (list.isEmpty()) return out
        out += HomeItem.RowItem(Row("$label adicionad${if (type == "series") "as" else "os"} recentemente", list.take(24)), HomeItem.NORMAL)
        val top = list.filter { JSONObjectHits.of(it) > 0 }.sortedByDescending { JSONObjectHits.of(it) }.take(10)
        if (top.size >= 3) out += HomeItem.RowItem(Row("Top 10 de $label hoje", top), HomeItem.TOP10)
        if (type == "movies") {
            val rated = list.filter { it.rating != null }.sortedByDescending { it.rating?.substringBefore('/')?.toDoubleOrNull() ?: 0.0 }.take(24)
            if (rated.size >= 4) out += HomeItem.RowItem(Row("Aclamados pela crítica", rated), HomeItem.NORMAL)
        }
        list.groupBy { it.genre?.split(',')?.firstOrNull()?.trim().orEmpty() }
            .filterKeys { it.isNotEmpty() }
            .filterValues { it.size >= 3 }
            .entries.sortedByDescending { it.value.size }
            .take(10)
            .forEach { (g, items) -> out += HomeItem.RowItem(Row("$label: $g", items.take(30)), HomeItem.NORMAL) }
        return out
    }

    private fun categories() {
        val genres = allCards.flatMap { c -> c.genre?.split(',')?.map { it.trim() } ?: emptyList() }
            .filter { it.isNotEmpty() }.groupingBy { it }.eachCount()
            .entries.sortedByDescending { it.value }.map { it.key }
        if (genres.isEmpty()) return toast("Ainda não há categorias")
        AlertDialog.Builder(this)
            .setTitle(if (filter == "series") "Categorias de séries" else if (filter == "movies") "Categorias de filmes" else "Categorias")
            .setItems(genres.toTypedArray()) { _, i ->
                val g = Api.enc(genres[i])
                val paths = when (filter) {
                    "series" -> listOf("/browse?type=series&genre=$g")
                    "movies" -> listOf("/browse?type=movies&genre=$g")
                    else -> listOf("/browse?type=movies&genre=$g", "/browse?type=series&genre=$g")
                }
                Nav.grid(this, genres[i], paths)
            }
            .show()
    }

    /* ---------------- novidades ---------------- */

    private fun loadNews() {
        startLoading()
        loadJob = lifecycleScope.launch {
            try {
                if (recent.isEmpty()) {
                    val home = Api.obj("/home")
                    recent = (home.optJSONArray("rows")?.objects() ?: emptyList())
                        .firstOrNull { it.s("key") == "recent" }
                        ?.let { Card.list(it.optJSONArray("items") ?: org.json.JSONArray()) } ?: emptyList()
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

    private fun loadMy() {
        val logged = Api.prefs.loggedIn
        findViewById<TextView>(R.id.userName).text = Api.prefs.userName ?: "Convidado"
        findViewById<TextView>(R.id.serverLabel).text = Api.base()
        findViewById<View>(R.id.btnMyLogin).visibility = if (logged) View.GONE else View.VISIBLE
        findViewById<View>(R.id.rowLogout).visibility = if (logged) View.VISIBLE else View.GONE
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
                        Api.call("/me/continue/${Api.enc(c.id ?: return@launch)}", "DELETE")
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
