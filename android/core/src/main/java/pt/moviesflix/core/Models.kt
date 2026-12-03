package pt.moviesflix.core

import org.json.JSONArray
import org.json.JSONObject

fun JSONObject.s(k: String): String? = if (!has(k) || isNull(k)) null else optString(k).takeIf { it.isNotBlank() }
fun JSONObject.n(k: String): Int = if (!has(k) || isNull(k)) 0 else optInt(k, 0)
fun JSONObject.bool(k: String): Boolean = when (val v = opt(k)) {
    is Boolean -> v
    is Number -> v.toInt() != 0
    is String -> v == "1" || v.equals("true", true)
    else -> false
}
fun JSONArray.objects(): List<JSONObject> = (0 until length()).mapNotNull { optJSONObject(it) }
fun JSONArray.strings(): List<String> = (0 until length()).mapNotNull { optString(it).takeIf { s -> s.isNotEmpty() } }

/** "Cartão" unificado de filme / série / episódio, tal como a API o devolve */
data class Card(
    val kind: String,
    val key: String,
    val id: String?,
    val title: String,
    val seriesKey: String?,
    val year: String?,
    val rating: String?,
    val genre: String?,
    val plot: String?,
    val imageId: String?,
    val firstId: String?,
    val seasons: Int,
    val season: Int,
    val episode: Int,
    val position: Int,
    val duration: Int,
    val json: String,
) {
    val isSeries: Boolean get() = kind == "series"
    val isEpisode: Boolean get() = kind == "episode"

    fun meta(): String = listOfNotNull(
        if (isEpisode) "T$season:E$episode" else null,
        year,
        rating?.substringBefore('/')?.let { "★ $it" },
        if (isSeries && seasons > 0) (if (seasons == 1) "1 temporada" else "$seasons temporadas") else null,
        genre?.split(',')?.map { it.trim() }?.filter { it.isNotEmpty() }?.take(3)?.joinToString(", ")?.takeIf { it.isNotEmpty() },
    ).joinToString("   ·   ")

    companion object {
        fun from(o: JSONObject) = Card(
            kind = o.s("kind") ?: "movie",
            key = o.s("key") ?: "",
            id = o.s("id"),
            title = o.s("title") ?: o.s("name") ?: "",
            seriesKey = o.s("series_key") ?: o.s("name"),
            year = o.s("year"),
            rating = o.s("imdbrating"),
            genre = o.s("genre"),
            plot = o.s("plot"),
            imageId = o.s("image_id"),
            firstId = o.s("first_id"),
            seasons = o.n("seasons"),
            season = o.n("season"),
            episode = o.n("episode"),
            position = o.n("position"),
            duration = o.n("duration"),
            json = o.toString(),
        )

        fun parse(s: String) = from(JSONObject(s))
        fun list(a: JSONArray) = a.objects().map { from(it) }
    }
}

data class Row(val title: String, val items: List<Card>, val key: String = "", val ranked: Boolean = false)
