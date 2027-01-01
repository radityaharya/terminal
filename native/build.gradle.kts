buildscript {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
    dependencies {
        classpath("com.android.tools.build:gradle:9.5.2")
        classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:2.5.0")
        classpath("org.jetbrains.kotlin:compose-compiler-gradle-plugin:2.5.0")
        classpath("org.jlleitschuh.gradle:ktlint-gradle:15.0.1")
    }
}

allprojects {
    repositories {
        google()
        mavenCentral()
    }
}
