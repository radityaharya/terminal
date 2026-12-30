plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jlleitschuh.gradle.ktlint")
}

ktlint {
    version = "1.8.0"
    filter { exclude { "uniffi" in it.file.path } }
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
        ndk { abiFilters += System.getenv("ABI") ?: "arm64-v8a" }
    }
    buildFeatures { compose = true }
    // The screen tests run on this computer, with the core built for it: `cargo build` in core first.
    testOptions.unitTests {
        isIncludeAndroidResources = true
        all {
            it.systemProperty("jna.library.path", rootProject.file("core/target/debug").path)
            it.systemProperty("roborazzi.test.record", "true")
        }
    }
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
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.11.0")
    implementation("androidx.navigation:navigation-compose:2.10.2")
    implementation("org.connectbot:termlib:0.5.1")
    // What the bindings call Rust with.
    implementation("net.java.dev.jna:jna:5.19.1@aar")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")

    testImplementation(compose)
    testImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
    testImplementation("junit:junit:4.13.2")
    // Android's own org.json is only a stub in tests on this computer.
    testImplementation("org.json:json:20250517")
    testImplementation("org.robolectric:robolectric:4.19-beta-1")
    testImplementation("io.github.takahirom.roborazzi:roborazzi:1.84.0")
    testImplementation("io.github.takahirom.roborazzi:roborazzi-compose:1.84.0")
    // JNA for this computer; the one above has only Android's libraries.
    testImplementation("net.java.dev.jna:jna:5.19.1")
}
