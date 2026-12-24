package pt.moviesflix.tv

import pt.moviesflix.core.*

import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.RecyclerView
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

class SearchActivity : AppCompatActivity() {

    private lateinit var query: EditText
    private lateinit var status: TextView
    private lateinit var grid: RecyclerView
    private val adapter = CardAdapter(onFocus = {}, onClick = { Nav.open(this, it) }, horizontal = false)
    private var job: Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_search)
        query = findViewById(R.id.query)
        status = findViewById(R.id.status)
        grid = findViewById(R.id.grid)
        grid.layoutManager = TvGridLayoutManager(this, 7) // ▲▼ não saltam para fora da grelha
        grid.adapter = adapter
        grid.itemAnimator = null

        query.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
            override fun afterTextChanged(s: Editable?) { search(s?.toString().orEmpty(), 450) }
        })
        query.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_SEARCH || action == EditorInfo.IME_ACTION_DONE) {
                search(query.text.toString(), 0)
                (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(query.windowToken, 0)
                grid.postDelayed({ grid.getChildAt(0)?.requestFocus() }, 300)
                true
            } else false
        }
        query.requestFocus()
    }

    private fun search(q: String, wait: Long) {
        job?.cancel()
        job = lifecycleScope.launch {
            if (wait > 0) delay(wait)
            val text = q.trim()
            if (text.isEmpty()) {
                adapter.items = emptyList()
                status.text = "Escreve o nome de um filme, série ou género"
                status.visibility = View.VISIBLE
                return@launch
            }
            try {
                val items = Card.list(Api.arr("/search?q=${Api.enc(text)}"))
                adapter.items = items
                status.text = "Nada encontrado para \"$text\""
                status.visibility = if (items.isEmpty()) View.VISIBLE else View.GONE
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                fail(e, status)
            }
        }
    }
}
