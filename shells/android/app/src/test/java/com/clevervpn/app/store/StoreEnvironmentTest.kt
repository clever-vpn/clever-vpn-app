package com.clevervpn.app.store

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class StoreEnvironmentTest {
    @Test
    fun playInstallerMapsToGoogle() {
        assertEquals("google", StoreEnvironment.storeForInstaller("com.android.vending"))
    }

    @Test
    fun sideloadAndOtherStoresAreNotGoogle() {
        assertNull(StoreEnvironment.storeForInstaller(null))
        assertNull(StoreEnvironment.storeForInstaller(""))
        assertNull(StoreEnvironment.storeForInstaller("com.example.otherstore"))
        assertNull(StoreEnvironment.storeForInstaller("com.android.vending.other"))
    }
}
