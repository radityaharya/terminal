# Rust calls these by name, and JNA finds them by reflection.
-keep class com.sun.jna.** { *; }
-keep class * extends com.sun.jna.Structure { *; }
-keep class * implements com.sun.jna.Library { *; }
-keep class * implements com.sun.jna.Callback { *; }
-keep class uniffi.** { *; }
-dontwarn java.awt.**

# The terminal widget's native half calls back into it.
-keep class org.connectbot.terminal.** { *; }

-dontwarn org.slf4j.impl.**

# So that a crash report names the place.
-keepattributes SourceFile,LineNumberTable

# Google's code scanner starts its parts by reflection. Its own rule keeps their names and not their
# constructors, which R8 then removes: scanning a setup code ended the app.
-keep class * implements com.google.firebase.components.ComponentRegistrar { <init>(); }
