package pt.moviesflix.tv

import pt.moviesflix.core.*

import android.animation.ValueAnimator
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.KeyEvent
import android.view.View
import android.widget.ImageView
import android.widget.ProgressBar
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.widget.TextViewCompat
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.RecyclerView
import com.bumptech.glide.Glide
import com.bumptech.glide.load.resource.drawable.DrawableTransitionOptions
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

class MainActivity : AppCompatActivity() {

    private lateinit var heroImage: ImageView
    private lateinit var heroTitle: TextView
    private lateinit var heroMeta: TextView
    private lateinit var heroPlot: TextView
    private lateinit var rowsList: RecyclerView
    private lateinit var grid: RecyclerView
    private lateinit var gridBox: View
    private lateinit var genreChips: RecyclerView
    private val genreAdapter = ChipAdapter(pickOnFocus = false) { pickGenre(it) }
    private lateinit var yearChips: RecyclerView
    private val yearAdapter = ChipAdapter(pickOnFocus = false) { pickYear(it) }
    private var gridAll: List<Card> = emptyList()
    private var genres: List<String> = emptyList()
    /** filtros de ano: rótulo → intervalo de anos */
    private var years: List<Pair<String, IntRange>> = emptyList()
    private lateinit var loading: ProgressBar
    private lateinit var status: TextView
    private lateinit var navs: Map<String, TextView>
    private lateinit var heroBox: View
    private lateinit var heroLayers: List<View>
    private var heroCollapsed = false
    private var heroAnim: ValueAnimator? = null

    private val rowsAdapter = RowsAdapter(::showHero, ::openCard, ::openDetails)
    private val gridAdapter = CardAdapter(::showHero, ::openCard, horizontal = false, onLong = ::openDetails)

    // pré-visualização: 2 s parado num cartão → ficha (TMDB/IMDb) e trailer no destaque
    private var focusedCard: Card? = null
    private var previewTask: Runnable? = null
    private var previewJob: Job? = null
    private var trailerView: android.webkit.WebView? = null
    private val details = mutableMapOf<String, org.json.JSONObject>()

    private var tab = "home"
    private var loadJob: Job? = null
    private var loadedOnce = false
    private val handler = Handler(Looper.getMainLooper())
    private var heroTask: Runnable? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Api.prefs.server.isBlank()) {
            startActivity(Intent(this, SetupActivity::class.java))
            finish()
            return
        }
        setContentView(R.layout.activity_main)
        CrashLog.showIfAny(this)

        heroImage = findViewById(R.id.heroImage)
        heroTitle = findViewById(R.id.heroTitle)
        heroMeta = findViewById(R.id.heroMeta)
        heroPlot = findViewById(R.id.heroPlot)
        rowsList = findViewById(R.id.rowsList)
        grid = findViewById(R.id.grid)
        gridBox = findViewById(R.id.gridBox)
        genreChips = findViewById(R.id.genreChips)
        genreChips.layoutManager = TvHorizontalLayoutManager(this)
        genreChips.adapter = genreAdapter
        genreChips.itemAnimator = null
        yearChips = findViewById(R.id.yearChips)
        yearChips.layoutManager = TvHorizontalLayoutManager(this)
        yearChips.adapter = yearAdapter
        yearChips.itemAnimator = null
        loading = findViewById(R.id.loading)
        status = findViewById(R.id.status)

        heroBox = findViewById(R.id.heroBox)
        heroLayers = listOf<View>(heroImage, findViewById<View>(R.id.heroFadeLeft), findViewById<View>(R.id.heroFadeBottom))

        rowsList.layoutManager = TvRowsLayoutManager(this)
        rowsList.adapter = rowsAdapter
        rowsList.itemAnimator = null
        grid.layoutManager = TvGridLayoutManager(this, 7)
        grid.adapter = gridAdapter
        grid.itemAnimator = null

        // desvanecer por cima só quando a lista já desceu (no topo não tapa nada)
        val fade = findViewById<View>(R.id.gridFade)
        val fadeOnScroll = object : RecyclerView.OnScrollListener() {
            override fun onScrolled(rv: RecyclerView, dx: Int, dy: Int) {
                fade.visibility = if (rv.canScrollVertically(-1)) View.VISIBLE else View.INVISIBLE
            }
        }
        rowsList.addOnScrollListener(fadeOnScroll)
        grid.addOnScrollListener(fadeOnScroll)

        // destaque (título, sinopse, imagem) só na 1.ª linha; ao descer some e as capas ganham espaço
        window.decorView.viewTreeObserver.addOnGlobalFocusChangeListener { _, now -> if (now != null) heroFor(now) }

        navs = mapOf(
            "home" to findViewById(R.id.navHome),
            "movies" to findViewById(R.id.navMovies),
            "series" to findViewById(R.id.navSeries),
            "list" to findViewById(R.id.navList),
        )
        navs.forEach { (t, v) -> v.setOnClickListener { load(t) } }
        findViewById<TextView>(R.id.navSearch).apply {
            navIcon(this, R.drawable.ic_search)
            setOnClickListener { startActivity(Intent(this@MainActivity, SearchActivity::class.java)) }
        }
        findViewById<TextView>(R.id.navSettings).apply {
            text = Api.prefs.viewerName ?: "Definições"
            navIcon(this, R.drawable.ic_settings)
            setOnClickListener { Nav.setup(this@MainActivity) }
        }

        load("home")
        Updater.checkOnStart(this, "tv-latest", BuildConfig.VERSION_CODE)
        // "Quem está a ver?" ao abrir a app (só se a conta tiver mais do que um perfil)
        if (Api.prefs.loggedIn && !Profiles.chosen) lifecycleScope.launch {
            if (Profiles.needsPicker()) startActivity(ProfilePickerActivity.intent(this@MainActivity))
        }
        // nome e fotografia de perfil atualizados (podem ter mudado no site ou no telemóvel)
        if (Api.prefs.loggedIn) lifecycleScope.launch {
            try { Api.rememberUser(Api.obj("/auth/me")); applyProfile() } catch (_: Exception) { }
        }
        applyProfile()
    }

    /** "Definições" no menu mostra o nome e a fotografia do utilizador */
    private fun applyProfile() {
        val nav = findViewById<TextView>(R.id.navSettings)
        nav.text = Api.prefs.viewerName ?: "Definições"
        val url = Api.avatarUrl() ?: return
        val size = (22 * resources.displayMetrics.density).toInt()
        Glide.with(this).asBitmap().load(url).override(size * 2, size * 2).circleCrop()
            .into(object : com.bumptech.glide.request.target.CustomTarget<android.graphics.Bitmap>() {
                override fun onResourceReady(b: android.graphics.Bitmap, t: com.bumptech.glide.request.transition.Transition<in android.graphics.Bitmap>?) {
                    val d = android.graphics.drawable.BitmapDrawable(resources, b).apply { setBounds(0, 0, size, size) }
                    nav.setCompoundDrawablesRelative(d, null, null, null)
                }
                override fun onLoadCleared(p: android.graphics.drawable.Drawable?) { }
            })
    }


    override fun onRestart() {
        super.onRestart()
        // ao voltar do player, atualiza "Continuar a ver"
        if (tab == "home" || tab == "list") load(tab)
        applyProfile()
    }

    private fun load(t: String) {
        tab = t
        setHeroCollapsed(false)
        findViewById<View>(R.id.gridFade).visibility = View.INVISIBLE
        navs.forEach { (k, v) -> v.isSelected = k == t }
        loadJob?.cancel()
        status.visibility = View.GONE
        loading.visibility = View.VISIBLE
        loadJob = lifecycleScope.launch {
            try {
                when (t) {
                    "home" -> loadHome()
                    "movies" -> showGrid(Card.list(Api.arr("/browse?type=movies&sort=recent")), "Ainda não há filmes")
                    "series" -> showGrid(Card.list(Api.arr("/browse?type=series&sort=recent")), "Ainda não há séries")
                    "list" -> {
                        if (!Api.prefs.loggedIn) showGrid(emptyList(), "Entra com o teu utilizador (Definições) para teres a tua lista")
                        else showGrid(Card.list(Api.arr("/me/list")), "A tua lista está vazia")
                    }
                }
                loadedOnce = true
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                fail(e, status)
            } finally {
                loading.visibility = View.GONE
            }
        }
    }

    private suspend fun loadHome() {
        val home = Api.obj("/home")
        val rows = mutableListOf<Row>()
        if (Api.prefs.loggedIn) {
            try {
                val cont = Card.list(Api.arr("/me/continue"))
                if (cont.isNotEmpty()) rows += Row("Continuar a ver", cont)
                val mine = Card.list(Api.arr("/me/list"))
                if (mine.isNotEmpty()) rows += Row("A minha lista", mine)
            } catch (e: ApiException) {
                if (e.code == 401 || e.pending) throw e
            }
        }
        home.optJSONArray("rows")?.objects()?.forEach { r ->
            val items = Card.list(r.optJSONArray("items") ?: org.json.JSONArray())
            if (items.isNotEmpty()) rows += Row(r.s("title") ?: "", items)
        }
        gridBox.visibility = View.GONE
        rowsList.visibility = View.VISIBLE
        rowsAdapter.rows = rows
        if (rows.isEmpty()) {
            status.text = "Ainda não há nada no catálogo"
            status.visibility = View.VISIBLE
            return
        }
        val hero = home.optJSONArray("hero")?.objects()?.firstOrNull()?.let { Card.from(it) } ?: rows[0].items[0]
        showHero(hero)
        rowsList.scrollToPosition(0)
        rowsList.postDelayed({
            val vh = rowsList.findViewHolderForAdapterPosition(0) as? RowsAdapter.VH
            vh?.list?.getChildAt(0)?.requestFocus()
        }, 200)
    }

    private fun showGrid(items: List<Card>, empty: String) {
        rowsList.visibility = View.GONE
        gridBox.visibility = View.VISIBLE
        gridAll = items
        // géneros desta lista (os mais comuns primeiro); "Todos" à frente
        genres = items.flatMap { c -> c.genre?.split(',')?.map { it.trim() }?.filter { it.isNotEmpty() } ?: emptyList() }
            .groupingBy { it }.eachCount().entries.sortedByDescending { it.value }.map { it.key }
        genreAdapter.labels = listOf("Todos") + genres.map(::genrePt)
        genreAdapter.selected = 0
        genreChips.visibility = if (genres.size >= 2) View.VISIBLE else View.GONE
        genreChips.scrollToPosition(0)
        // anos: os 3 mais recentes um a um, depois por décadas, e "antes de 1980"
        val ys = items.mapNotNull { it.year?.take(4)?.toIntOrNull() }.toSet()
        val now = java.util.Calendar.getInstance().get(java.util.Calendar.YEAR)
        val buckets = mutableListOf<Pair<String, IntRange>>()
        for (y in now downTo now - 2) if (y in ys) buckets += "$y" to y..y
        var d = ((now - 3) / 10) * 10
        while (d >= 1980) {
            val range = d..minOf(d + 9, now - 3)
            if (ys.any { it in range }) buckets += "Anos ${d.toString().takeLast(2)}" to range
            d -= 10
        }
        if (ys.any { it < 1980 }) buckets += "Antes de 1980" to 0..1979
        years = buckets
        yearAdapter.labels = listOf("Todos os anos") + buckets.map { it.first }
        yearAdapter.selected = 0
        yearChips.visibility = if (buckets.size >= 2) View.VISIBLE else View.GONE
        yearChips.scrollToPosition(0)
        gridAdapter.items = items
        grid.scrollToPosition(0)
        if (items.isEmpty()) {
            status.text = empty
            status.visibility = View.VISIBLE
            navs[tab]?.requestFocus()
            return
        }
        showHero(items[0])
        grid.postDelayed({ grid.getChildAt(0)?.requestFocus() }, 150)
    }

    /** filtrar a grelha por género / ano (OK num botão) — os dois filtros juntam-se */
    private fun pickGenre(i: Int) { genreAdapter.selected = i; applyFilters() }
    private fun pickYear(i: Int) { yearAdapter.selected = i; applyFilters() }

    private fun applyFilters() {
        val g = genres.getOrNull(genreAdapter.selected - 1)
        val yr = years.getOrNull(yearAdapter.selected - 1)?.second
        val items = gridAll.filter { c ->
            (g == null || c.genre?.split(',')?.any { it.trim() == g } == true) &&
                (yr == null || (c.year?.take(4)?.toIntOrNull()?.let { it in yr } == true))
        }
        gridAdapter.items = items
        grid.scrollToPosition(0)
        status.text = "Nada com estes filtros"
        status.visibility = if (items.isEmpty()) View.VISIBLE else View.GONE
        if (items.isNotEmpty()) showHero(items[0])
    }

    /** linha (Início) ou fila da grelha onde está o foco: > 0 esconde o destaque, no menu ou na 1.ª mostra */
    private fun heroFor(focused: View) {
        val collapse = when {
            rowsList.visibility == View.VISIBLE && isInside(focused, rowsList) ->
                (rowsList.findContainingViewHolder(focused)?.bindingAdapterPosition ?: 0) > 0
            gridBox.visibility == View.VISIBLE && isInside(focused, grid) ->
                (grid.findContainingViewHolder(focused)?.bindingAdapterPosition ?: 0) >= 7
            else -> { stopPreview(); focusedCard = null; false }
        }
        setHeroCollapsed(collapse)
    }

    private fun isInside(v: View, parent: View): Boolean {
        var p: android.view.ViewParent? = v.parent
        while (p != null) { if (p === parent) return true; p = p.parent }
        return false
    }

    private fun setHeroCollapsed(c: Boolean) {
        if (c == heroCollapsed) return
        heroCollapsed = c
        val full = (140 * resources.displayMetrics.density).toInt()
        val from = heroBox.layoutParams.height
        val to = if (c) 0 else full
        heroAnim?.cancel()
        heroAnim = ValueAnimator.ofInt(from, to).apply {
            duration = 220
            addUpdateListener {
                val h = it.animatedValue as Int
                heroBox.layoutParams = heroBox.layoutParams.apply { height = h }
                val a = h.toFloat() / full
                heroBox.alpha = a
                heroLayers.forEach { v -> v.alpha = a * (if (v === heroImage) 0.9f else 1f) }
            }
            start()
        }
    }

    private fun showHero(c: Card) {
        schedulePreview(c)
        heroTitle.text = c.title
        // a meio: diz quanto falta e que OK continua
        val left = if (!c.isSeries && c.duration > 0 && c.position > 0) (c.duration - c.position) / 60 else -1
        heroMeta.text = if (left >= 0)
            "▶ Continuar (OK)   ·   faltam ${if (left < 1) "menos de 1" else left} min" + c.meta().let { if (it.isBlank()) "" else "   ·   $it" }
        else c.meta()
        heroPlot.text = c.plot ?: ""
        heroTask?.let(handler::removeCallbacks)
        val task = Runnable {
            if (isDestroyed) return@Runnable
            val url = Api.imageUrl(c.imageId)
            if (url != null) {
                Glide.with(this).load(url).centerCrop()
                    .transition(DrawableTransitionOptions.withCrossFade(300))
                    .into(heroImage)
            } else heroImage.setImageDrawable(null)
        }
        heroTask = task
        handler.postDelayed(task, 250)
    }

    private fun openCard(c: Card) = Nav.open(this, c)
    private fun openDetails(c: Card) = Nav.details(this, c)

    private fun schedulePreview(c: Card) {
        stopPreview()
        focusedCard = c
        val task = Runnable { if (focusedCard === c && !isFinishing) startPreview(c) }
        previewTask = task
        handler.postDelayed(task, 2000)
    }

    private fun startPreview(c: Card) {
        previewJob = lifecycleScope.launch {
            val d = try {
                details[c.key] ?: run {
                    val sk = c.seriesKey
                    val mid = c.id
                    val imdb = when {
                        c.isSeries && sk != null -> Api.obj("/series/${Api.enc(sk)}").s("imdbid")
                        !c.isSeries && mid != null -> Api.obj("/media/${Api.enc(mid)}?lite=1").s("imdbid")
                        else -> null
                    } ?: return@launch
                    Api.obj("/title/${Api.enc(imdb)}?type=${if (c.isSeries) "series" else "movies"}").also { details[c.key] = it }
                }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (_: Exception) { return@launch }
            if (focusedCard !== c || isFinishing) return@launch
            setHeroCollapsed(false) // mostra o destaque mesmo noutras linhas; volta a esconder ao mexer
            (d.s("plotLocal") ?: d.s("plot"))?.let { heroPlot.text = it }
            val runtime = d.n("runtime").takeIf { it > 0 && !c.isSeries }?.let { if (it >= 60) "${it / 60}h ${it % 60}m" else "${it}m" }
            val rating = if (d.has("rating") && !d.isNull("rating")) "★ " + "%.1f".format(d.optDouble("rating")).replace('.', ',') else null
            val genresTxt = d.optJSONArray("genres")?.strings().orEmpty().take(3).joinToString(", ").takeIf { it.isNotEmpty() }
            val hint = if (c.isSeries) "OK: episódios" else "OK: ver   ·   manter OK: detalhes"
            heroMeta.text = listOfNotNull(d.s("years") ?: c.year, runtime, rating, genresTxt, hint).joinToString("   ·   ")
            d.s("backdrop")?.let { Glide.with(this@MainActivity).load(it).centerCrop().transition(DrawableTransitionOptions.withCrossFade(300)).into(heroImage) }
            val trailer = d.optJSONObject("trailer")?.takeIf { it.s("type") == "youtube" }?.s("key")
            if (trailer != null) showTrailer(trailer)
        }
    }

    /** trailer do YouTube sem som, por cima da imagem do destaque (como a ficha do site) */
    private fun showTrailer(key: String) {
        val w = trailerView ?: try {
            android.webkit.WebView(this).also { wv ->
                wv.isFocusable = false
                wv.isFocusableInTouchMode = false
                wv.descendantFocusability = android.view.ViewGroup.FOCUS_BLOCK_DESCENDANTS
                wv.setBackgroundColor(android.graphics.Color.BLACK)
                wv.settings.javaScriptEnabled = true
                wv.settings.mediaPlaybackRequiresUserGesture = false
                wv.settings.domStorageEnabled = true
                val root = heroImage.parent as android.view.ViewGroup
                val lp = android.widget.FrameLayout.LayoutParams(heroImage.layoutParams.width, heroImage.layoutParams.height,
                    android.view.Gravity.TOP or android.view.Gravity.END)
                root.addView(wv, root.indexOfChild(heroImage) + 1, lp) // as sombras do destaque ficam por cima
                trailerView = wv
            }
        } catch (_: Exception) { return } // aparelho sem WebView: fica a imagem
        val base = android.net.Uri.parse(Api.normalize(Api.prefs.server)).let { "${it.scheme}://${it.host}/" }
        val src = "https://www.youtube-nocookie.com/embed/$key?autoplay=1&mute=1&controls=0&loop=1&playlist=$key" +
            "&modestbranding=1&rel=0&playsinline=1&iv_load_policy=3&disablekb=1"
        val html = "<html><body style=\"margin:0;background:#000;overflow:hidden\">" +
            "<iframe src=\"$src\" style=\"position:absolute;inset:0;width:100%;height:100%;border:0\" allow=\"autoplay; encrypted-media\"></iframe></body></html>"
        w.alpha = 0f
        w.visibility = View.VISIBLE
        w.loadDataWithBaseURL(base, html, "text/html", "utf-8", null)
        w.animate().alpha(1f).setStartDelay(1500).setDuration(500).start() // dá tempo ao vídeo de arrancar
    }

    private fun stopPreview() {
        previewTask?.let(handler::removeCallbacks)
        previewTask = null
        previewJob?.cancel()
        trailerView?.let {
            it.animate().cancel()
            if (it.visibility == View.VISIBLE) { it.visibility = View.GONE; it.loadUrl("about:blank") }
        }
    }

    override fun onPause() {
        stopPreview()
        focusedCard = null
        trailerView?.onPause()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        trailerView?.onResume()
    }

    /** ícone monocromático com a mesma cor (normal/selecionado/foco) e altura do texto do menu */
    private fun navIcon(tv: TextView, res: Int) {
        val d = ContextCompat.getDrawable(this, res)?.mutate() ?: return
        val size = (tv.textSize * 1.15f).toInt()
        d.setBounds(0, 0, size, size)
        tv.setCompoundDrawablesRelative(d, null, null, null)
        tv.compoundDrawablePadding = (6 * resources.displayMetrics.density).toInt()
        TextViewCompat.setCompoundDrawableTintList(tv, tv.textColors)
    }

    // manter ▼/▲ carregado: no máximo um passo a cada ~140 ms, para o scroll acompanhar o foco
    // (sem isto o foco chegava a sair da grelha para o menu de cima e voltava — um "loop")
    private var lastRepeat = 0L

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val vertical = event.keyCode == KeyEvent.KEYCODE_DPAD_DOWN || event.keyCode == KeyEvent.KEYCODE_DPAD_UP
        val horizontal = event.keyCode == KeyEvent.KEYCODE_DPAD_LEFT || event.keyCode == KeyEvent.KEYCODE_DPAD_RIGHT
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount > 0 && (vertical || horizontal)) {
            val now = SystemClock.uptimeMillis()
            if (now - lastRepeat < (if (vertical) 140 else 70)) return true
            lastRepeat = now
            // a repetir para cima a partir da 1.ª linha da grelha não salta para o menu (só com um toque)
            if (event.keyCode == KeyEvent.KEYCODE_DPAD_UP && gridBox.visibility == View.VISIBLE) {
                val item = currentFocus?.let { grid.findContainingItemView(it) }
                if (item != null && grid.getChildAdapterPosition(item) in 0 until 7) return true
            }
            if (event.keyCode == KeyEvent.KEYCODE_DPAD_UP && rowsList.visibility == View.VISIBLE) {
                val row = currentFocus?.let { rowsList.findContainingItemView(it) }
                if (row != null && rowsList.getChildAdapterPosition(row) == 0) return true
            }
        }
        return super.dispatchKeyEvent(event)
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        trailerView?.destroy()
        super.onDestroy()
    }
}

/** nomes dos géneros (vêm do IMDb em inglês) */
private val GENRES_PT = mapOf(
    "action" to "Ação", "adventure" to "Aventura", "animation" to "Animação", "biography" to "Biografia",
    "comedy" to "Comédia", "crime" to "Crime", "documentary" to "Documentário", "drama" to "Drama",
    "family" to "Família", "fantasy" to "Fantasia", "film-noir" to "Film noir", "game-show" to "Concursos",
    "history" to "História", "horror" to "Terror", "music" to "Música", "musical" to "Musical",
    "mystery" to "Mistério", "news" to "Notícias", "reality-tv" to "Reality TV", "romance" to "Romance",
    "sci-fi" to "Ficção científica", "science fiction" to "Ficção científica", "short" to "Curtas",
    "sport" to "Desporto", "talk-show" to "Talk-shows", "thriller" to "Thriller", "war" to "Guerra", "western" to "Western",
)

fun genrePt(g: String): String = GENRES_PT[g.trim().lowercase()] ?: g
