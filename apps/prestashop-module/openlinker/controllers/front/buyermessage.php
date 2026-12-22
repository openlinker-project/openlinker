<?php
/**
 * Buyer Message Front Controller (#3608)
 *
 * HMAC-authed POST endpoint the OpenLinker backend calls to answer a buyer in a
 * customer thread, the way the shop's own back office does: the reply is a
 * `CustomerMessage` written by a shop employee, the shop emails the buyer its
 * standard `reply_msg` mail with a link back to the thread, and the thread is
 * closed. The webservice cannot do this: a message it creates has no author
 * (`id_employee = 0` reads as the buyer) and sends no email.
 *
 * URL: .../index.php?fc=module&module=openlinker&controller=buyermessage
 *
 * Headers: X-OpenLinker-Timestamp / X-OpenLinker-Signature, the contract of
 * cartshipping and importorder (HMAC-SHA256 of timestamp + "." + rawBody).
 *
 * Body (JSON):
 *   { id_customer_thread: int, message: string }
 *
 * Responses:
 *   200 {ok: true, id_customer_message: int, date_add: string, mail_sent: bool}
 *   400 {ok: false, error: 'invalid-body' | 'invalid-fields' | 'message-not-valid'}
 *   401 {ok: false, error: <HmacRequestVerifier reason>}
 *   404 {ok: false, error: 'thread-not-found'}
 *   405 {ok: false, error: 'method-not-allowed'}
 *   409 {ok: false, error: 'replayed-request'}
 *   500 {ok: false, error: 'no-employee' | 'persist-failed'}
 *
 * The author is `OPENLINKER_REPLY_EMPLOYEE_ID` when set, otherwise the first
 * active employee with the SuperAdmin profile.
 *
 * @module prestashop-module/controllers
 * @see {@link HmacRequestVerifier} for signature verification
 *
 * @author OpenLinker Team
 * @version 1.0.0
 */

if (!defined('_PS_VERSION_')) {
    exit;
}

class OpenLinkerBuyerMessageModuleFrontController extends ModuleFrontController
{
    /** @var bool Skip the PS theme/Smarty pipeline - JSON only. */
    public $ajax = true;

    public function postProcess()
    {
        if (!isset($_SERVER['REQUEST_METHOD']) || $_SERVER['REQUEST_METHOD'] !== 'POST') {
            $this->jsonResponse(405, ['ok' => false, 'error' => 'method-not-allowed']);
        }

        require_once $this->module->getLocalPath() . 'classes/HmacRequestVerifier.php';
        require_once $this->module->getLocalPath() . 'classes/ReplayGuard.php';

        $rawBody = (string) @file_get_contents('php://input');
        $timestampHeader = isset($_SERVER['HTTP_X_OPENLINKER_TIMESTAMP']) ? (string) $_SERVER['HTTP_X_OPENLINKER_TIMESTAMP'] : null;
        $signatureHeader = isset($_SERVER['HTTP_X_OPENLINKER_SIGNATURE']) ? (string) $_SERVER['HTTP_X_OPENLINKER_SIGNATURE'] : null;
        $secret = (string) Configuration::get('OPENLINKER_WEBHOOK_SECRET');

        try {
            HmacRequestVerifier::verify($rawBody, $timestampHeader, $signatureHeader, $secret);
        } catch (Exception $e) {
            $this->jsonResponse(401, ['ok' => false, 'error' => $e->getMessage()]);
        }

        if (!ReplayGuard::claim('buyermessage', $signatureHeader)) {
            $this->jsonResponse(409, ['ok' => false, 'error' => 'replayed-request']);
        }

        $data = json_decode($rawBody, true);
        if (!is_array($data) || !isset($data['id_customer_thread']) || !isset($data['message'])) {
            $this->jsonResponse(400, ['ok' => false, 'error' => 'invalid-body']);
        }

        $idThread = (int) $data['id_customer_thread'];
        $text = trim((string) $data['message']);
        if ($idThread <= 0 || $text === '') {
            $this->jsonResponse(400, ['ok' => false, 'error' => 'invalid-fields']);
        }

        $thread = new CustomerThread($idThread);
        if (!Validate::isLoadedObject($thread)) {
            $this->jsonResponse(404, ['ok' => false, 'error' => 'thread-not-found']);
        }

        $idEmployee = $this->resolveEmployeeId();
        if ($idEmployee <= 0) {
            $this->jsonResponse(500, ['ok' => false, 'error' => 'no-employee']);
        }

        // Same validation the back office applies to a typed reply.
        if (!Validate::isCleanHtml($text)) {
            $this->jsonResponse(400, ['ok' => false, 'error' => 'message-not-valid']);
        }

        $message = new CustomerMessage();
        $message->id_employee = $idEmployee;
        $message->id_customer_thread = (int) $thread->id;
        $message->ip_address = (int) ip2long(Tools::getRemoteAddr());
        $message->message = $text;
        $message->private = 0;
        $message->read = 1;
        if (!$message->add()) {
            $this->jsonResponse(500, ['ok' => false, 'error' => 'persist-failed']);
        }

        $mailSent = $this->sendReplyMail($thread, $text);

        $thread->status = 'closed';
        $thread->update();

        $this->jsonResponse(200, [
            'ok' => true,
            'id_customer_message' => (int) $message->id,
            'date_add' => (string) $message->date_add,
            'mail_sent' => $mailSent,
        ]);
    }

    /**
     * @return int
     */
    private function resolveEmployeeId()
    {
        $configured = (int) Configuration::get('OPENLINKER_REPLY_EMPLOYEE_ID');
        if ($configured > 0) {
            $employee = new Employee($configured);
            if (Validate::isLoadedObject($employee) && $employee->active) {
                return $configured;
            }
        }

        return (int) Db::getInstance()->getValue(
            'SELECT id_employee FROM `' . _DB_PREFIX_ . 'employee`'
            . ' WHERE active = 1 AND id_profile = ' . (int) _PS_ADMIN_PROFILE_
            . ' ORDER BY id_employee ASC'
        );
    }

    /**
     * The shop's own "an answer to your message is available" mail, as the back
     * office sends it. A failed mail does not undo the saved reply: the buyer
     * still finds it in the thread, and OpenLinker reports `mail_sent: false`.
     *
     * @param CustomerThread $thread
     * @param string $text
     * @return bool
     */
    private function sendReplyMail(CustomerThread $thread, $text)
    {
        $email = (string) $thread->email;
        if ($email === '' || !Validate::isEmail($email)) {
            return false;
        }

        $customer = new Customer((int) $thread->id_customer);
        $link = Tools::url(
            $this->context->link->getPageLink('contact', true, null, null, false, (int) $thread->id_shop),
            'id_customer_thread=' . (int) $thread->id . '&token=' . $thread->token
        );
        $vars = [
            '{reply}' => Tools::nl2br(Tools::htmlentitiesUTF8($text)),
            '{link}' => $link,
            '{firstname}' => Validate::isLoadedObject($customer) ? $customer->firstname : '',
            '{lastname}' => Validate::isLoadedObject($customer) ? $customer->lastname : '',
        ];
        $subject = $this->context->getTranslator()->trans(
            'An answer to your message is available #ct%thread_id% #tc%token%',
            ['%thread_id%' => (int) $thread->id, '%token%' => $thread->token],
            'Emails.Subject',
            Language::getLocaleById((int) $thread->id_lang)
        );

        try {
            return (bool) Mail::Send(
                (int) $thread->id_lang,
                'reply_msg',
                $subject,
                $vars,
                $email,
                null,
                null,
                null,
                null,
                null,
                _PS_MAIL_DIR_,
                true,
                (int) $thread->id_shop
            );
        } catch (Exception $e) {
            PrestaShopLogger::addLog(
                'OpenLinker: reply mail failed for customer thread ' . (int) $thread->id . ': ' . $e->getMessage(),
                2, null, 'CustomerThread', (int) $thread->id
            );

            return false;
        }
    }

    public function displayAjax()
    {
        // JSON responses are emitted from postProcess().
    }

    /**
     * @param int $status
     * @param array $body
     * @return void
     */
    private function jsonResponse($status, array $body)
    {
        http_response_code($status);
        header('Content-Type: application/json');
        echo json_encode($body);
        exit;
    }
}
