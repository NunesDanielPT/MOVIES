plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// no GitHub Actions o número da execução vira o versionCode (permite atualizar por cima)
fun env(name: String): String? = System.getenv(name)?.takeIf { it.isNotBlank() }

val buildNumber = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()

android {
    namespace = "pt.moviesflix.tv"
    compileSdk = 35

    defaultConfig {
        applicationId = "pt.moviesflix.tv"
        minSdk = 21
        targetSdk = 35
        versionCode = buildNumber
        versionName = "1.0.$buildNumber"
    }

    // chave de assinatura para instalar por sideload; pode ser substituída por segredos (TV_KEYSTORE…)
    signingConfigs {
        create("sideload") {
            storeFile = rootProject.file(env("TV_KEYSTORE") ?: "moviesflix.keystore")
            storePassword = env("TV_KEYSTORE_PASSWORD") ?: "moviesflix"
            keyAlias = env("TV_KEY_ALIAS") ?: "moviesflix"
            keyPassword = env("TV_KEY_PASSWORD") ?: "moviesflix"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("sideload")
        }
        debug {
            signingConfig = signingConfigs.getByName("sideload")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        buildConfig = true
    }
    lint {
        abortOnError = false
        checkReleaseBuilds = false
    }
}

dependencies {
    implementation(project(":core"))
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.recyclerview:recyclerview:1.3.2")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("com.github.bumptech.glide:glide:4.16.0")
    implementation("androidx.media3:media3-exoplayer:1.5.1")
    implementation("androidx.media3:media3-ui:1.5.1")
    implementation("androidx.media3:media3-datasource-okhttp:1.5.1")
    implementation("com.github.bumptech.glide:okhttp3-integration:4.16.0")
}
