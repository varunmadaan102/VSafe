package com.vsafe.android

import android.app.Application
import dagger.hilt.android.HiltAndroidApp

@HiltAndroidApp
class VSafeApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        // Initialize any global singletons here
    }
}