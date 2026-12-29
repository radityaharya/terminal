plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "app.terminal.phone"
    compileSdk {
        version = release(37) { minorApiLevel = 1 }
    }
    defaultConfig {
        // Its own id, so that it installs beside the web view app.
        applicationId = "app.terminal.phone"
        // What the terminal widget needs.
        minSdk = 29
        targetSdk = 37
        versionCode = 1
        versionName = "0.3.1"
        ndk { abiFilters += "arm64-v8a" }
    }
    buildFeatures { compose = true }
    // The bindings that build-core.sh writes.
    sourceSets["main"].kotlin.directories.add("src/main/uniffi")
}

dependencies {
    val compose = platform("androidx.compose:compose-bom:2026.12.00")
    implementation(compose)
    implementation("androidx.compose.material3:material3")
    implementation("com.composables:icons-lucide:1.1.0")
    // Reads a sync setup code with the camera, without the app asking for the camera.
    implementation("com.google.android.gms:play-services-code-scanner:16.1.0")
    implementation("androidx.activity:activity-compose:1.13.1")
    implementation("androidx.navigation:navigation-compose:2.10.2")
    implementation("org.connectbot:termlib:0.5.1")
    // What the bindings call Rust with.
    implementation("net.java.dev.jna:jna:5.19.1@aar")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
}
