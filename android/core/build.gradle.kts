plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

// código partilhado pelas apps (TV e telemóvel): cliente da API e modelos
android {
    namespace = "pt.moviesflix.core"
    compileSdk = 35
    defaultConfig {
        minSdk = 21
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    api("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    api("com.squareup.okhttp3:okhttp:4.12.0")
    api("org.conscrypt:conscrypt-android:2.5.3")
    // aspeto das legendas (partilhado pelas apps TV e telemóvel)
    api("androidx.media3:media3-ui:1.5.1")
    api("androidx.media3:media3-common:1.5.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    // atualizações da app (lifecycleScope)
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
}
