package pt.moviesflix.tv

import pt.moviesflix.core.*

import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.ImageView
import android.widget.ProgressBar
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.LinearLayoutManager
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
    private lateinit var loading: ProgressBar
    private lateinit var status: TextView
    private lateinit var navs: Map<String, TextView>

    private val rowsAdapter = RowsAdapter(::showHero, ::openCard)
    private val gridAdapter = CardAdapter(::showHero, ::openCard, horizontal = false)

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

        heroImage = findViewById(R.id.heroImage)
        heroTitle = findViewById(R.id.heroTitle)
        heroMeta = findViewById(R.id.heroMeta)
        heroPlot = findViewById(R.id.heroPlot)
        rowsList = findViewById(R.id.rowsList)
        grid = findViewById(R.id.grid)
        loading = findViewById(R.id.loading)
        status = findViewById(R.id.status)

        rowsList.layoutManager = LinearLayoutManager(this)
        rowsList.adapter = rowsAdapter
        rowsList.itemAnimator = null
        grid.layoutManager = GridLayoutManager(this, 7)
        grid.adapter = gridAdapter
        grid.itemAnimator = null

        navs = mapOf(
            "home" to findViewById(R.id.navHome),
            "movies" to findViewById(R.id.navMovies),
            "series" to findViewById(R.id.navSeries),
            "list" to findViewById(R.id.navList),
        )
        navs.forEach { (t, v) -> v.setOnClickListener { load(t) } }
        findViewById<TextView>(R.id.navSearch).setOnClickListener { startActivity(Intent(this, SearchActivity::class.java)) }
        findViewById<TextView>(R.id.navSettings).apply {
            text = Api.prefs.userName?.let { "⚙  $it" } ?: "⚙  Definições"
            setOnClickListener { Nav.setup(this@MainActivity) }
        }

        load("home")
    }

    override fun onRestart() {
        super.onRestart()
        // ao voltar do player, atualiza "Continuar a ver"
        if (tab == "home" || tab == "list") load(tab)
    }

    private fun load(t: String) {
        tab = t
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
        grid.visibility = View.GONE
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
        grid.visibility = View.VISIBLE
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

    private fun showHero(c: Card) {
        heroTitle.text = c.title
        heroMeta.text = c.meta()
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

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }
}
