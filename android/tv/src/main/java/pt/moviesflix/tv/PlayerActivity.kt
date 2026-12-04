package pt.moviesflix.tv

import pt.moviesflix.core.*

import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.KeyEvent
import android.view.WindowManager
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
import androidx.media3.ui.PlayerView
import kotlinx.coroutines.launch
import org.json.JSONObject

@OptIn(UnstableApi::class)
class PlayerActivity : AppCompatActivity() {

    companion object {
        private var subHintShown = false
    }

    private lateinit var playerView: PlayerView
    private lateinit var titleView: TextView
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
            .setSeekBackIncrementMs(10_000)
            .setSeekForwardIncrementMs(10_000)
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
        // ☰ Menu, botão de legendas do comando ou ▲ (com os controlos escondidos): aspeto das legendas
        if (event.action == KeyEvent.ACTION_DOWN && (event.keyCode == KeyEvent.KEYCODE_MENU || event.keyCode == KeyEvent.KEYCODE_CAPTIONS ||
                (event.keyCode == KeyEvent.KEYCODE_DPAD_UP && !playerView.isControllerFullyVisible))) {
            SubtitleSettingsActivity.open(this)
            return true
        }
        // com os controlos escondidos, esquerda/direita avançam/recuam 10 s
        if (event.action == KeyEvent.ACTION_DOWN && !playerView.isControllerFullyVisible) {
            when (event.keyCode) {
                KeyEvent.KEYCODE_DPAD_LEFT -> { player?.seekBack(); playerView.showController(); return true }
                KeyEvent.KEYCODE_DPAD_RIGHT -> { player?.seekForward(); playerView.showController(); return true }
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
    }

    override fun onStop() {
        handler.removeCallbacks(saver)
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
