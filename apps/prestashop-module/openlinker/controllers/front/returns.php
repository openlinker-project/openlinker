<?php
/**
 * OpenLinker merchandise-returns read endpoint (#4624)
 *
 * POST /index.php?fc=module&module=openlinker&controller=returns
 *
 * The webservice exposes `order_returns` without its lines (OrderReturn
 * declares no webservice associations), so OpenLinker could see that a buyer
 * asked to return something but not what. This endpoint answers with each
 * return and its lines in one read.
 *
 * Body (signed exactly like cartshipping / importorder):
 *   {"id": 12}                       - one return
 *   {"sinceId": 0, "limit": 50}      - returns with a larger id, ascending
 *
 * Response:
 *   {"ok": true, "returns": [{
 *     "id": 12, "idOrder": 7, "state": 2, "question": "...",
 *     "dateAdd": "2026-12-21 10:00:00", "dateUpd": "...",
 *     "lines": [{"idOrderDetail": 31, "productId": 5, "productAttributeId": 0,
 *                "reference": "SKU", "name": "...", "quantity": 1,
 *                "unitPriceTaxIncl": 19.9}]
 *   }]}
 *
 * A read is not replay-guarded: repeating it returns the same data and
 * changes nothing. The timestamp window still bounds a captured request.
 */

if (!defined('_PS_VERSION_')) {
    exit;
}

class OpenLinkerReturnsModuleFrontController extends ModuleFrontController
{
    /** @var bool JSON only, no theme pipeline. */
    public $ajax = true;

    const MAX_LIMIT = 100;

    public function postProcess()
    {
        if (!isset($_SERVER['REQUEST_METHOD']) || $_SERVER['REQUEST_METHOD'] !== 'POST') {
            $this->jsonError(405, 'method-not-allowed');
            return;
        }

        require_once $this->module->getLocalPath() . 'classes/HmacRequestVerifier.php';

        $rawBody   = (string) @file_get_contents('php://input');
        $timestamp = isset($_SERVER['HTTP_X_OPENLINKER_TIMESTAMP']) ? (string) $_SERVER['HTTP_X_OPENLINKER_TIMESTAMP'] : null;
        $signature = isset($_SERVER['HTTP_X_OPENLINKER_SIGNATURE']) ? (string) $_SERVER['HTTP_X_OPENLINKER_SIGNATURE'] : null;
        $secret    = (string) Configuration::get('OPENLINKER_WEBHOOK_SECRET');

        try {
            HmacRequestVerifier::verify($rawBody, $timestamp, $signature, $secret);
        } catch (Exception $e) {
            $this->jsonError(401, $e->getMessage());
            return;
        }

        $body = json_decode($rawBody, true);
        if (!is_array($body)) {
            $this->jsonError(400, 'invalid-body');
            return;
        }

        $db = Db::getInstance();
        if (isset($body['id'])) {
            $where = 'r.`id_order_return` = ' . (int) $body['id'];
            $limit = 1;
        } else {
            $where = 'r.`id_order_return` > ' . (int) (isset($body['sinceId']) ? $body['sinceId'] : 0);
            $limit = max(1, min(self::MAX_LIMIT, (int) (isset($body['limit']) ? $body['limit'] : 50)));
        }

        $headers = $db->executeS(
            'SELECT r.`id_order_return`, r.`id_order`, r.`state`, r.`question`, r.`date_add`, r.`date_upd`'
            . ' FROM `' . _DB_PREFIX_ . 'order_return` r WHERE ' . $where
            . ' ORDER BY r.`id_order_return` ASC LIMIT ' . (int) $limit
        );
        if ($headers === false) {
            $this->jsonError(500, 'read-failed');
            return;
        }

        $returns = [];
        foreach ($headers as $row) {
            $returns[] = [
                'id' => (int) $row['id_order_return'],
                'idOrder' => (int) $row['id_order'],
                'state' => (int) $row['state'],
                'question' => (string) $row['question'],
                'dateAdd' => (string) $row['date_add'],
                'dateUpd' => (string) $row['date_upd'],
                'lines' => $this->linesOf((int) $row['id_order_return']),
            ];
        }

        $this->jsonOk(['ok' => true, 'returns' => $returns]);
    }

    /**
     * @param int $idOrderReturn
     * @return array
     */
    private function linesOf($idOrderReturn)
    {
        $rows = Db::getInstance()->executeS(
            'SELECT d.`id_order_detail`, d.`product_quantity`, od.`product_id`, od.`product_attribute_id`,'
            . ' od.`product_reference`, od.`product_name`, od.`unit_price_tax_incl`'
            . ' FROM `' . _DB_PREFIX_ . 'order_return_detail` d'
            . ' LEFT JOIN `' . _DB_PREFIX_ . 'order_detail` od ON od.`id_order_detail` = d.`id_order_detail`'
            . ' WHERE d.`id_order_return` = ' . (int) $idOrderReturn
            . ' ORDER BY d.`id_order_detail` ASC'
        );

        $lines = [];
        foreach ($rows ?: [] as $row) {
            $lines[] = [
                'idOrderDetail' => (int) $row['id_order_detail'],
                'productId' => (int) $row['product_id'],
                'productAttributeId' => (int) $row['product_attribute_id'],
                'reference' => (string) $row['product_reference'],
                'name' => (string) $row['product_name'],
                'quantity' => (int) $row['product_quantity'],
                'unitPriceTaxIncl' => (float) $row['unit_price_tax_incl'],
            ];
        }
        return $lines;
    }

    public function displayAjax()
    {
        // No-op. Every path in postProcess() exits.
    }

    private function jsonOk(array $body)
    {
        http_response_code(200);
        header('Content-Type: application/json');
        echo json_encode($body);
        exit;
    }

    private function jsonError($status, $reason)
    {
        http_response_code((int) $status);
        header('Content-Type: application/json');
        echo json_encode(['ok' => false, 'error' => (string) $reason]);
        exit;
    }
}
