<?php
/**
 * Module upgrade 1.12.0 - register the merchandise-return hooks (#4624).
 *
 * A return a buyer opened in PrestaShop reached OpenLinker only if an operator
 * typed it in again. install() registers the hooks for a fresh install; this
 * upgrade adds them to a shop already running the module.
 */

if (!defined('_PS_VERSION_')) {
    exit;
}

/**
 * @param OpenLinker $module
 * @return bool
 */
function upgrade_module_1_12_0($module)
{
    foreach (['actionObjectOrderReturnAddAfter', 'actionObjectOrderReturnUpdateAfter'] as $hook) {
        if (!$module->isRegisteredInHook($hook) && !$module->registerHook($hook)) {
            return false;
        }
    }
    return true;
}
