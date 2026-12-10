package com.clevervpn.app.store

import android.content.Context
import android.os.Build

/**
 * 商店渠道识别：生产只看**安装来源**，不看构建标记。
 *
 * Play 安装的包 installer 是 `com.android.vending`；侧载、其它商店、本地 adb 安装一律 null。
 */
object StoreEnvironment {
    const val PLAY_STORE_PACKAGE = "com.android.vending"
    const val GOOGLE = "google"

    /**
     * API 30+ 用 `getInstallSourceInfo`（能识别 Play 的“由其它 App 安装”），
     * 旧系统退回 `getInstallerPackageName`。读不到就当非商店，不能猜。
     */
    fun installerPackage(context: Context): String? = runCatching {
        val packageName = context.packageName
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            context.packageManager.getInstallSourceInfo(packageName).installingPackageName
        } else {
            @Suppress("DEPRECATION")
            context.packageManager.getInstallerPackageName(packageName)
        }
    }.getOrNull()

    /** 纯映射，单测直接测这个（不依赖 Context）。 */
    fun storeForInstaller(installerPackage: String?): String? =
        if (installerPackage == PLAY_STORE_PACKAGE) GOOGLE else null
}
