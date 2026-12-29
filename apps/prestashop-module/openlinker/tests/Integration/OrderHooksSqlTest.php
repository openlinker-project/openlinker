<?php
/**
 * Order hooks against a real outbox table (#4645)
 *
 * Calls the module's hook handlers the way PrestaShop does and checks which
 * events are left queued. See OutboxDedupSqlTest for how to start MySQL.
 */

use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/prestashop-stubs.php';

if (!defined('_PS_VERSION_')) {
    define('_PS_VERSION_', '8.1.0');
}
if (!class_exists('CarrierModule')) {
    class CarrierModule
    {
    }
}
require_once dirname(__DIR__, 2) . '/openlinker.php';

final class OrderHooksSqlTest extends TestCase
{
    private const TABLE = 'ps_openlinker_webhook_outbox';

    /** @var PDO */
    private static $pdo;

    /** @var OpenLinker */
    private $module;

    public static function setUpBeforeClass(): void
    {
        $dsn = getenv('OPENLINKER_TEST_MYSQL_DSN');
        if ($dsn === false || $dsn === '') {
            self::markTestSkipped('OPENLINKER_TEST_MYSQL_DSN is not set');
        }

        self::$pdo = new PDO(
            $dsn,
            getenv('OPENLINKER_TEST_MYSQL_USER') ?: 'root',
            getenv('OPENLINKER_TEST_MYSQL_PASSWORD') ?: 'root',
            [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]
        );
        Db::boot(self::$pdo);
    }

    protected function setUp(): void
    {
        Configuration::set(['ENABLE_ORDER_EVENTS' => 1, 'OPENLINKER_CONNECTION_ID' => 'conn-1']);
        PrestaShopLogger::$logs = [];

        // The real constructor needs a shop; the hooks use no instance state.
        $class = new ReflectionClass(OpenLinker::class);
        $this->module = $class->newInstanceWithoutConstructor();

        self::$pdo->exec('DROP TABLE IF EXISTS `' . self::TABLE . '`');
        $create = $class->getMethod('createOutboxTable');
        $create->setAccessible(true);
        self::assertTrue((bool)$create->invoke($this->module));
    }

    protected function tearDown(): void
    {
        self::assertSame([], PrestaShopLogger::$logs, 'a hook logged an error');
    }

    public function testStatusChangeIsReportedWithItsNewStatus(): void
    {
        $this->addStatus(7, 4);

        self::assertSame([['order.status_changed', '7', '{"newStatusId":4}']], $this->events());
    }

    public function testStatusRowOfAnOrderWaitingToBeReportedIsSkipped(): void
    {
        // Before PrestaShop 8.0: order.created first, the status row second.
        $this->module->hookActionValidateOrderAfter(['order' => (object)['id' => 7]]);
        $this->addStatus(7, 2);
        $this->addStatus(8, 2);

        self::assertSame(
            [['order.created', '7', null], ['order.status_changed', '8', '{"newStatusId":2}']],
            $this->events()
        );
    }

    public function testNewOrderReplacesItsQueuedStatusChange(): void
    {
        // From PrestaShop 8.0: the status row first, order.created second.
        $this->addStatus(7, 2);
        $this->module->hookActionValidateOrderAfter(['order' => (object)['id' => 7]]);

        self::assertSame([['order.created', '7', null]], $this->events());
    }

    public function testEveryOrderOfASplitCartIsReportedAsCreated(): void
    {
        $this->addStatus(7, 2);
        $this->addStatus(8, 2);
        $this->module->hookActionValidateOrderAfter([
            'order' => (object)['id' => 8],
            'orders' => [(object)['id' => 7], (object)['id' => 8]],
        ]);

        self::assertSame([['order.created', '7', null], ['order.created', '8', null]], $this->events());
    }

    public function testNothingIsReportedWhileOrderEventsAreOff(): void
    {
        Configuration::set(['ENABLE_ORDER_EVENTS' => 0, 'OPENLINKER_CONNECTION_ID' => 'conn-1']);

        $this->addStatus(7, 2);
        $this->module->hookActionValidateOrderAfter(['order' => (object)['id' => 7]]);

        self::assertSame([], $this->events());
    }

    private function addStatus(int $orderId, int $statusId): void
    {
        $this->module->hookActionOrderHistoryAddAfter([
            'order_history' => (object)['id_order' => $orderId, 'id_order_state' => $statusId],
        ]);
    }

    private function events(): array
    {
        return self::$pdo
            ->query('SELECT `event_type`, `external_id`, `payload_json` FROM `' . self::TABLE . '` ORDER BY `id`')
            ->fetchAll(PDO::FETCH_NUM);
    }
}
