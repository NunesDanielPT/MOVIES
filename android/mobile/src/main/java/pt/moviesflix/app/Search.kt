package pt.moviesflix.app

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.widget.TextViewCompat
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import pt.moviesflix.core.*

/**
 * Pesquisa: caixa no topo, filtros Tudo/Filmes/Séries, e sem texto escrito:
 * pesquisas recentes, géneros do catálogo e "Os mais procurados". Ao escrever: grelha de capas.
 */
class SearchActivity : AppCompatActivity() {
    private lateinit var query: EditText
    private lateinit var clear: View
    private lateinit var searching: View
    private lateinit var idle: View
    private lateinit var resultsBox: View
    private lateinit var resultsTitle: TextView
    private lateinit var emptyBox: View
    private lateinit var emptyTitle: TextView
    private lateinit var status: TextView
    private lateinit var recentBox: View
    private lateinit var recentList: LinearLayout
    private lateinit var genresTitle: View
    private lateinit var genres: FlowLayout
    private lateinit var topTitle: TextView
    private lateinit var filters: Map<String, TextView>

    private val topAdapter = SearchRowAdapter({ Preview.show(this, it) }, { Preview.play(this, it) }, ranked = true)
    private val results by lazy { PosterAdapter({ open(it) }, columns = 3) }
    private var job: Job? = null
    private var filter = "all"
    private var lastResults: List<Card> = emptyList()
    private var lastQuery = ""

    private val history by lazy { getSharedPreferences("moviesflix.search", Context.MODE_PRIVATE) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_search)
        query = findViewById(R.id.query)
        clear = findViewById(R.id.btnClear)
        searching = findViewById(R.id.searching)
        idle = findViewById(R.id.idle)
        resultsBox = findViewById(R.id.resultsBox)
        resultsTitle = findViewById(R.id.resultsTitle)
        emptyBox = findViewById(R.id.emptyBox)
        emptyTitle = findViewById(R.id.emptyTitle)
        status = findViewById(R.id.status)
        recentBox = findViewById(R.id.recentBox)
        recentList = findViewById(R.id.recentList)
        genresTitle = findViewById(R.id.genresTitle)
        genres = findViewById(R.id.genres)
        topTitle = findViewById(R.id.topTitle)

        findViewById<View>(R.id.btnBack).setOnClickListener { finish() }
        clear.setOnClickListener { query.setText(""); showKeyboard() }
        findViewById<View>(R.id.recentClear).setOnClickListener { saveRecent(emptyList()); renderRecent() }

        // ícone "tendência" a vermelho no título (drawableTint só existe a partir do Android 6)
        ContextCompat.getDrawable(this, R.drawable.ic_trending)?.mutate()?.let { d ->
            d.setBounds(0, 0, dp(22), dp(22))
            topTitle.setCompoundDrawablesRelative(d, null, null, null)
        }
        TextViewCompat.setCompoundDrawableTintList(topTitle, ColorStateList.valueOf(ContextCompat.getColor(this, R.color.red)))

        filters = mapOf(
            "all" to findViewById(R.id.fAll),
            "movies" to findViewById(R.id.fMovies),
            "series" to findViewById(R.id.fSeries),
        )
        filters.forEach { (k, v) -> v.setOnClickListener { setFilter(k) } }
        setFilter("all")

        findViewById<RecyclerView>(R.id.topList).apply {
            layoutManager = LinearLayoutManager(this@SearchActivity)
            adapter = topAdapter
        }
        findViewById<RecyclerView>(R.id.results).apply {
            layoutManager = GridLayoutManager(this@SearchActivity, 3)
            adapter = results
        }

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
                hideKeyboard()
                addRecent(query.text.toString())
                true
            } else false
        }

        renderRecent()
        showIdle()
        loadSuggestions()
    }

    /* ---------------- sem texto: recentes, géneros, mais procurados ---------------- */

    private fun loadSuggestions() = lifecycleScope.launch {
        try {
            val home = Api.obj("/home")
            val rows = home.optJSONArray("rows")?.objects() ?: emptyList()
            fun row(key: String) = rows.firstOrNull { it.s("key") == key }?.let { Card.list(it.optJSONArray("items") ?: JSONArray()) } ?: emptyList()
            var pick = row("top") + row("recent")
            if (pick.isEmpty()) pick = rows.flatMap { Card.list(it.optJSONArray("items") ?: JSONArray()) }
            topAdapter.allItems = pick.distinctBy { it.key }.take(30)
            applyFilterToTop()

            // géneros mais frequentes no catálogo
            val counts = mutableMapOf<String, Int>()
            rows.flatMap { Card.list(it.optJSONArray("items") ?: JSONArray()) }.distinctBy { it.key }.forEach { c ->
                c.genre?.split(',')?.map { it.trim() }?.filter { it.isNotEmpty() }?.forEach { g -> counts[g] = (counts[g] ?: 0) + 1 }
            }
            renderGenres(counts.entries.sortedByDescending { it.value }.map { it.key }.take(12))
        } catch (e: Exception) {
            if (query.text.isNullOrBlank()) showEmpty("Não foi possível carregar", e.message ?: "Tenta outra vez.")
        }
    }

    private fun renderGenres(list: List<String>) {
        genres.removeAllViews()
        genresTitle.visibility = if (list.isEmpty()) View.GONE else View.VISIBLE
        list.forEach { g ->
            genres.addView(TextView(this).apply {
                text = g
                setTextColor(Color.WHITE)
                textSize = 14f
                setBackgroundResource(R.drawable.chip_genre)
                setPadding(dp(14), dp(9), dp(14), dp(9))
                setOnClickListener {
                    query.setText(g)
                    query.setSelection(g.length)
                    hideKeyboard()
                    addRecent(g)
                }
            })
        }
    }

    private fun renderRecent() {
        val items = recent()
        recentList.removeAllViews()
        recentBox.visibility = if (items.isEmpty()) View.GONE else View.VISIBLE
        items.forEach { term ->
            val row = LayoutInflater.from(this).inflate(R.layout.item_recent_search, recentList, false)
            row.findViewById<TextView>(R.id.rText).text = term
            row.setOnClickListener {
                query.setText(term)
                query.setSelection(term.length)
                hideKeyboard()
                addRecent(term)
            }
            row.findViewById<View>(R.id.rRemove).setOnClickListener {
                saveRecent(recent().filter { it != term })
                renderRecent()
            }
            recentList.addView(row)
        }
    }

    private fun recent(): List<String> = history.getString("recent", "")!!.split('\n').filter { it.isNotBlank() }
    private fun saveRecent(list: List<String>) = history.edit().putString("recent", list.take(8).joinToString("\n")).apply()
    private fun addRecent(term: String) {
        val t = term.trim()
        if (t.length < 2) return
        saveRecent(listOf(t) + recent().filter { !it.equals(t, ignoreCase = true) })
        renderRecent()
    }

    /* ---------------- filtros ---------------- */

    private fun setFilter(f: String) {
        filter = f
        filters.forEach { (k, v) -> v.isSelected = k == f }
        applyFilterToTop()
        if (lastQuery.isNotEmpty()) renderResults()
    }

    private fun matches(c: Card) = when (filter) {
        "movies" -> !c.isSeries && !c.isEpisode
        "series" -> c.isSeries || c.isEpisode
        else -> true
    }

    private fun applyFilterToTop() {
        topAdapter.items = topAdapter.allItems.filter(::matches).take(15)
        topTitle.visibility = if (topAdapter.items.isEmpty()) View.GONE else View.VISIBLE
    }

    /* ---------------- pesquisa ---------------- */

    private fun search(q: String) {
        job?.cancel()
        val text = q.trim()
        if (text.isEmpty()) {
            lastQuery = ""
            searching.visibility = View.GONE
            showIdle()
            return
        }
        searching.visibility = View.VISIBLE
        job = lifecycleScope.launch {
            delay(300)
            try {
                lastResults = Card.list(Api.arr("/search?q=${Api.enc(text)}"))
                lastQuery = text
                renderResults()
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                if (e is ApiException && (e.code == 401 || e.pending)) { fail(e); return@launch }
                showEmpty("Algo correu mal", e.message ?: "Tenta outra vez.")
            } finally {
                searching.visibility = View.GONE
            }
        }
    }

    private fun renderResults() {
        val items = lastResults.filter(::matches)
        results.items = items
        if (items.isEmpty()) {
            val what = when (filter) { "movies" -> "filmes"; "series" -> "séries"; else -> "resultados" }
            showEmpty("Sem $what para “$lastQuery”", "Experimenta outro título, um género ou um ano.")
            return
        }
        resultsTitle.text = if (items.size == 1) "1 resultado" else "${items.size} resultados"
        idle.visibility = View.GONE
        emptyBox.visibility = View.GONE
        resultsBox.visibility = View.VISIBLE
    }

    private fun open(c: Card) {
        addRecent(lastQuery)
        Preview.show(this, c)
    }

    /* ---------------- estados ---------------- */

    private fun showIdle() {
        idle.visibility = View.VISIBLE
        resultsBox.visibility = View.GONE
        emptyBox.visibility = View.GONE
    }

    private fun showEmpty(title: String, text: String) {
        emptyTitle.text = title
        status.text = text
        idle.visibility = View.GONE
        resultsBox.visibility = View.GONE
        emptyBox.visibility = View.VISIBLE
    }

    private fun showKeyboard() {
        query.requestFocus()
        (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager).showSoftInput(query, InputMethodManager.SHOW_IMPLICIT)
    }

    private fun hideKeyboard() {
        (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(query.windowToken, 0)
        query.clearFocus()
    }
}
