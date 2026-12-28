<?php

use PHPUnit\Framework\TestCase;

/**
 * Hook registration invariants for openlinker.php.
 *
 * The module file cannot be loaded here - it extends PrestaShop's Module and
 * pulls half the framework with it - so these read the source. That is enough
 * for the two mistakes that are silent at runtime: a hook registered on install
 * but never unregistered, and a hook registered with no handler method, which
 * PrestaShop calls and quietly does nothing with.
 */
class ModuleHookRegistrationTest extends TestCase
{
    /** @var string */
    private static $source;

    public static function setUpBeforeClass(): void
    {
        self::$source = file_get_contents(dirname(__DIR__, 2) . '/openlinker.php');
    }

    /**
     * @return string[][] one entry per `$hooks = [...]` literal in the file
     */
    private function hookLists(): array
    {
        preg_match_all('/\$hooks = \[(.*?)\];/s', self::$source, $matches);

        $lists = [];
        foreach ($matches[1] as $block) {
            preg_match_all("/'([A-Za-z]+)'/", $block, $names);
            $lists[] = $names[1];
        }

        return $lists;
    }

    public function testInstallAndUninstallRegisterTheSameHooks(): void
    {
        $lists = $this->hookLists();

        self::assertCount(2, $lists, 'expected exactly the install and uninstall hook lists');
        self::assertSame($lists[0], $lists[1], 'install and uninstall hook lists diverged');
    }

    public function testProductDeleteHookIsRegistered(): void
    {
        foreach ($this->hookLists() as $list) {
            self::assertContains('actionProductDelete', $list);
        }
    }

    public function testEveryRegisteredHookHasAHandler(): void
    {
        foreach ($this->hookLists()[0] as $hook) {
            self::assertStringContainsString(
                'public function hook' . ucfirst($hook) . '(',
                self::$source,
                'hook ' . $hook . ' is registered but has no handler method'
            );
        }
    }

    public function testProductDeleteHandlerEnqueuesADeletionEvent(): void
    {
        $start = strpos(self::$source, 'public function hookActionProductDelete(');
        self::assertNotFalse($start);

        $body = substr(self::$source, $start, 4000);

        self::assertStringContainsString("'eventType' => 'product.deleted'", $body);
        self::assertStringContainsString("'objectType' => 'product'", $body);
        // The subject is the PrestaShop product id; OpenLinker resolves it to an
        // internal id through the existing identifier mapping.
        self::assertStringContainsString("'externalId' => (string)\$productId", $body);
    }

    public function testReturnHooksAreRegisteredAndReportReturnEvents(): void
    {
        foreach ($this->hookLists() as $list) {
            self::assertContains('actionObjectOrderReturnAddAfter', $list);
            self::assertContains('actionObjectOrderReturnUpdateAfter', $list);
        }

        $start = strpos(self::$source, 'private function enqueueReturnEvent(');
        self::assertNotFalse($start);
        $body = substr(self::$source, $start, 2500);
        self::assertStringContainsString("'objectType' => 'return'", $body);
        self::assertStringContainsString("'externalId' => (string) \$returnId", $body);
        self::assertStringContainsString("Configuration::get('ENABLE_ORDER_EVENTS')", $body);
    }

    public function testBothOrderHooksAreRegistered(): void
    {
        foreach ($this->hookLists() as $list) {
            self::assertContains('actionValidateOrder', $list);
            self::assertContains('actionValidateOrderAfter', $list);
        }
    }

    /**
     * PrestaShop 8.0 and later fires both order hooks for one order, so the
     * older one must report nothing there.
     */
    public function testLegacyOrderHookStopsWhereTheLaterHookExists(): void
    {
        $start = strpos(self::$source, 'public function hookActionValidateOrder(');
        self::assertNotFalse($start);
        $end = strpos(self::$source, 'public function hookActionValidateOrderAfter(');
        self::assertNotFalse($end);
        $body = substr(self::$source, $start, $end - $start);

        $guard = strpos($body, "version_compare(_PS_VERSION_, self::VALIDATE_ORDER_AFTER_SINCE, '>=')");
        $report = strpos($body, '$this->hookActionValidateOrderAfter($params);');
        self::assertNotFalse($guard);
        self::assertNotFalse($report);
        self::assertLessThan($report, $guard, 'the version guard must run before the event is reported');
        self::assertStringContainsString("const VALIDATE_ORDER_AFTER_SINCE = '8.0.0';", self::$source);
    }

    public function testModuleInstallsFromPrestaShop176(): void
    {
        self::assertMatchesRegularExpression("/'min' => '1\\.7\\.6\\.0'/", self::$source);
    }
}
