package pt.moviesflix.tv

import pt.moviesflix.core.*

import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.KeyEvent
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.annotation.OptIn
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.DefaultTimeBar
import androidx.media3.ui.PlayerView
import kotlinx.coroutines.launch
import org.json.JSONObject

@OptIn(UnstableApi::class)
class PlayerActivity : AppCompatActivity() {

    companion object {
        private var subHintShown = false
        private const val SEEK_FIRST_MS = 5_000L
        private const val SEEK_MAX_MS = 30_000L
        private const val SEEK_REPEAT_MS = 260L
    }

    private lateinit var playerView: PlayerView
    private lateinit var titleView: TextView
    private lateinit var skip: SkipOverlay
    private val skipTicker = object : Runnable {
        override fun run() {
            player?.let { p -> if (p.duration > 0 && p.duration != C.TIME_UNSET) skip.tick(p.currentPosition, p.duration) }
            handler.postDelayed(this, 500)
        }
    }
    private var player: ExoPlayer? = null

    private var mediaId = ""
    private var nextId: String? = null
    private var nextLabel: String? = null
    private val handler = Handler(Looper.getMainLooper())

    private val saver = object : Runnable {
        override fun run() {
            saveProgress()
            handler.postDelayed(this, 10_000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContentView(R.layout.activity_player)
        playerView = findViewById(R.id.playerView)
        titleView = findViewById(R.id.playerTitle)

        val id = intent.getStringExtra("id") ?: run { finish(); return }
        initPlayer()
        // "Saltar intro" / "Próximo episódio" (marcas do painel); OK do comando carrega no botão
        skip = SkipOverlay(this, playerView.parent as FrameLayout, tv = true,
            onSeek = { ms -> player?.seekTo(ms) },
            onNext = { nextId?.let { saveProgress(); load(it, resume = false) } })
        lifecycleScope.launch { skip.loadConfig() }
        playerView.setControllerVisibilityListener(PlayerView.ControllerVisibilityListener { v -> titleView.visibility = v })

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (playerView.isControllerFullyVisible) playerView.hideController() else finish()
            }
        })

        load(id, intent.getBooleanExtra("resume", true))
    }

    private fun initPlayer() {
        val headers = Api.prefs.token?.let { mapOf("Authorization" to "Bearer $it") } ?: emptyMap()
        val http = OkHttpDataSource.Factory(Api.http)
            .setUserAgent("MOVIESFLIX-TV")
            .setDefaultRequestProperties(headers)
        val dataSource = DefaultDataSource.Factory(this, http)
        val p = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(dataSource))
            .setSeekBackIncrementMs(SEEK_FIRST_MS)
            .setSeekForwardIncrementMs(SEEK_FIRST_MS)
            .build()
        p.trackSelectionParameters = p.trackSelectionParameters.buildUpon()
            .setPreferredTextLanguage("pt")
            .build()
        p.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_ENDED) onEnded()
            }

            override fun onPlayerError(error: PlaybackException) {
                // pergunta à API o motivo (ecrãs a mais, sessão terminada, corte do administrador…)
                lifecycleScope.launch {
                    try {
                        Api.play(mediaId)
                        toast("Não foi possível reproduzir (${error.errorCodeName})")
                    } catch (e: Exception) {
                        fail(e)
                        finish()
                    }
                }
            }
        })
        playerView.player = p
        // barra de tempo com o foco: o mesmo passo (e aceleração) que com os controlos escondidos
        playerView.findViewById<DefaultTimeBar>(androidx.media3.ui.R.id.exo_progress)?.setKeyTimeIncrement(SEEK_FIRST_MS)
        applySubStyle()
        player = p
    }

    private fun load(id: String, resume: Boolean) = lifecycleScope.launch {
        if (mediaId.isNotBlank() && mediaId != id) Api.stop(mediaId)
        mediaId = id
        nextId = null
        val m = try {
            Api.obj("/media/${Api.enc(id)}?lite=1")
        } catch (e: Exception) {
            fail(e); finish(); return@launch
        }
        val isSeries = m.s("type") == "series"
        skip.reset(m, null)
        titleView.text = if (isSeries) "${m.s("name") ?: ""}  ·  T${m.n("season")}:E${m.n("episode")}" else (m.s("name") ?: "")

        var startMs = 0L
        if (resume && Api.prefs.loggedIn) {
            try {
                val p = Api.obj("/me/progress/${Api.enc(id)}")
                val pos = p.n("position"); val dur = p.n("duration")
                if (pos > 20 && (dur == 0 || pos < dur * 0.93)) startMs = pos * 1000L
            } catch (_: Exception) { }
        }

        // reserva o ecrã + link do vídeo (protegido, se estiver ligado no servidor)
        val q = try { Api.play(id) } catch (e: Exception) { fail(e); finish(); return@launch }
        val item = MediaItem.Builder().setUri(Api.streamUrl(id, q))
        if (m.bool("has_subtitle")) {
            item.setSubtitleConfigurations(
                listOf(
                    MediaItem.SubtitleConfiguration.Builder(Uri.parse(Api.subtitleUrl(id, q)))
                        .setMimeType(MimeTypes.TEXT_VTT)
                        .setLanguage("pt")
                        .setLabel("Português")
                        .setSelectionFlags(C.SELECTION_FLAG_DEFAULT)
                        .build()
                )
            )
        }
        player?.apply {
            setMediaItem(item.build(), startMs)
            prepare()
            playWhenReady = true
        }
        Api.fire("/media/${Api.enc(id)}/hit", "POST")
        if (isSeries) findNext(m)
    }

    /** descobre o episódio seguinte para avançar automaticamente */
    private suspend fun findNext(m: JSONObject) {
        try {
            val key = m.s("series_key") ?: m.s("name") ?: return
            val s = Api.obj("/series/${Api.enc(key)}")
            val all = (s.optJSONArray("seasons")?.objects() ?: emptyList())
                .flatMap { it.optJSONArray("episodes")?.objects() ?: emptyList() }
            val idx = all.indexOfFirst { it.s("id") == mediaId }
            if (idx >= 0 && idx + 1 < all.size) {
                val n = all[idx + 1]
                nextId = n.s("id")
                nextLabel = "T${n.n("season")}:E${n.n("episode")}"
                skip.setNext(nextLabel)
            }
        } catch (_: Exception) { }
    }

    private fun onEnded() {
        saveProgress()
        val next = nextId
        if (next != null) {
            toast("A seguir: $nextLabel")
            load(next, resume = false)
        } else finish()
    }

    private fun saveProgress() {
        val p = player ?: return
        if (!Api.prefs.loggedIn || mediaId.isBlank()) return
        val dur = p.duration
        if (dur <= 0 || dur == C.TIME_UNSET) return
        val body = JSONObject().put("position", p.currentPosition / 1000).put("duration", dur / 1000)
        Api.fire("/me/progress/${Api.enc(mediaId)}", "PUT", body)
    }

    private val seek = Seek()

    /**
     * Avançar/recuar com aceleração: 1.º toque 5 s; a manter carregado 5 → 10 → 20 → 30 s por passo,
     * no máximo um passo a cada [SEEK_REPEAT_MS] (as repetições do comando chegam a ~20 por segundo).
     * A posição pretendida acumula-se aqui (não depende do player já ter acabado o seek anterior).
     */
    private inner class Seek {
        var active = false
        private var forward = true
        private var target = 0L
        private var startedAt = 0L
        private var lastStep = 0L

        fun press(fwd: Boolean, repeat: Int) {
            val p = player ?: return
            val now = SystemClock.uptimeMillis()
            if (!active || repeat == 0 || fwd != forward) {
                active = true
                forward = fwd
                startedAt = now
                lastStep = 0L
                target = p.currentPosition
            }
            if (lastStep != 0L && now - lastStep < SEEK_REPEAT_MS) return
            lastStep = now
            val held = now - startedAt
            val step = when {
                held < 1_200 -> SEEK_FIRST_MS
                held < 2_500 -> 10_000L
                held < 4_000 -> 20_000L
                else -> SEEK_MAX_MS
            }
            val dur = p.duration.takeIf { it > 0 && it != C.TIME_UNSET }
            target = (if (forward) target + step else target - step).coerceAtLeast(0L)
            if (dur != null) target = target.coerceAtMost((dur - 1_000).coerceAtLeast(0L))
            p.seekTo(target)
            playerView.showController()
        }

        fun release() {
            active = false
            lastStep = 0L
        }
    }

    /** estilo e ligar/desligar das legendas, tal como escolhido em "Aspeto das legendas" */
    private fun applySubStyle() {
        SubStyle.apply(playerView.subtitleView, this)
        val p = player ?: return
        p.trackSelectionParameters = p.trackSelectionParameters.buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !SubStyle.enabled(this))
            .build()
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_BACK) return super.dispatchKeyEvent(event)
        // "Saltar intro" / "Próximo episódio" à vista: OK carrega, ◀/▶ escolhe
        if (!playerView.isControllerFullyVisible && ::skip.isInitialized && skip.handleKey(event)) return true
        // ☰ Menu, botão de legendas do comando ou ▲ (com os controlos escondidos): aspeto das legendas
        if (event.action == KeyEvent.ACTION_DOWN && (event.keyCode == KeyEvent.KEYCODE_MENU || event.keyCode == KeyEvent.KEYCODE_CAPTIONS ||
                (event.keyCode == KeyEvent.KEYCODE_DPAD_UP && !playerView.isControllerFullyVisible))) {
            SubtitleSettingsActivity.open(this)
            return true
        }
        // esquerda/direita (controlos escondidos ou barra de tempo com o foco): avança/recua 5 s;
        // a manter carregado o passo vai aumentando até 30 s (como no YouTube)
        if (event.keyCode == KeyEvent.KEYCODE_DPAD_LEFT || event.keyCode == KeyEvent.KEYCODE_DPAD_RIGHT ||
            event.keyCode == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD || event.keyCode == KeyEvent.KEYCODE_MEDIA_REWIND) {
            val onTimeBar = currentFocus?.id == androidx.media3.ui.R.id.exo_progress
            val media = event.keyCode == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD || event.keyCode == KeyEvent.KEYCODE_MEDIA_REWIND
            if (media || onTimeBar || !playerView.isControllerFullyVisible || seek.active) {
                val forward = event.keyCode == KeyEvent.KEYCODE_DPAD_RIGHT || event.keyCode == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD
                when (event.action) {
                    KeyEvent.ACTION_DOWN -> seek.press(forward, event.repeatCount)
                    KeyEvent.ACTION_UP -> seek.release()
                }
                return true
            }
        }
        return playerView.dispatchKeyEvent(event) || super.dispatchKeyEvent(event)
    }

    override fun onStart() {
        super.onStart()
        if (player != null) applySubStyle()
        if (!subHintShown) {
            subHintShown = true
            toast("▲ ou ☰ no comando: aspeto das legendas")
        }
        handler.postDelayed(saver, 10_000)
        handler.post(skipTicker)
    }

    override fun onStop() {
        handler.removeCallbacks(saver)
        handler.removeCallbacks(skipTicker)
        saveProgress()
        player?.pause()
        super.onStop()
    }

    override fun onDestroy() {
        Api.stop(mediaId)
        handler.removeCallbacksAndMessages(null)
        player?.release()
        player = null
        super.onDestroy()
    }
}
