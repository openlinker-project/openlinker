# UI glossary: English and Polish

The terms an operator meets in OpenLinker, with the one Polish form the UI uses for each. Translators and agents use this table so the same thing is never called two names. See [ADR-081](./architecture/adrs/081-frontend-owned-ui-translation.md) and [frontend-architecture.md § Internationalization](./frontend-architecture.md#internationalization-i18n).

Add a row when a new domain term reaches the UI. Change a row only together with every copy file that uses it.

## How Polish copy is written

- **Buttons and menu items** use the imperative, second person singular, no pronoun: "Zapisz zmiany", "Utwórz przesyłkę", "Anuluj".
- **Messages** are neutral and direct. No "Pan/Pani", no exclamation marks, no apologies: "Nie udało się zapisać zmian. Spróbuj ponownie."
- **Sentence case** in both languages; only proper names are capitalised.
- **Plural forms**: every count has `one`, `few`, `many` and `other` forms (1 zamówienie, 2 zamówienia, 5 zamówień; `other` is for fractions, 1,5 zamówienia). The count is written `{n}`; keep the token.
- **Brand and platform names are not translated**: OpenLinker, Allegro, Erli, InPost, Paczkomat, DPD, WooCommerce, PrestaShop, Subiekt, inFakt, KSeF.
- **Legal and tax terms already in Polish stay as they are**: NIP, KSeF, UPO, paragon, faktura.
- A plain hyphen, never an em dash.

## Terms

| English (UI) | Polish (UI) | Notes |
|---|---|---|
| Order | Zamówienie | |
| Order line | Pozycja zamówienia | |
| Listing / offer | Oferta | marketplace listing |
| Product | Produkt | |
| Product master | Główny sklep | the connection that owns the product catalogue; use this form everywhere (`oms-onboarding`, `oms-core`, `returns`). `connections.json` capability copy still says "katalog produktów" for the catalogue itself |
| Variant | Wariant | |
| Batch | Partia | a bulk offer-creation run; "ponów partię", never "batch" in Polish copy |
| Customer | Klient | |
| Buyer | Kupujący | the person who placed the order |
| Seller | Sprzedawca | |
| Ship by | Termin wysyłki | the deadline for sending an order; never "Wyślij do", which reads as an address |
| Clearance | Przyjęcie | a tax authority accepting an invoice (KSeF); "Czeka na przyjęcie" while it waits, never "rozliczenie", which reads as payment |
| Connection | Połączenie | a configured integration instance |
| Sales space | Przestrzeń sprzedaży | one shop or brand with its own connections. Say it in full where the term is introduced (a guide, an error, the name of a list); everywhere else the short form "space" / "przestrzeń", as in "Wszystkie przestrzenie". Belonging to none is "No space" / "Bez przestrzeni"; connections grouped outside any space are "Other connections" / "Inne połączenia". Never "firma" |
| Integration | Integracja | the product type (Allegro, PrestaShop, ...) |
| Marketplace | Marketplace | kept in English, common in Polish e-commerce |
| Online shop | Sklep internetowy | |
| Sales channel | Kanał sprzedaży | |
| Destination | Kanał docelowy | where a listing or product is published (a connection, not a place) |
| Shipment | Przesyłka | |
| Parcel | Paczka | |
| Shipping label | Etykieta nadawcza | |
| Tracking number | Numer przesyłki | what the buyer is given to follow the parcel; the same identifier as the waybill number, so use "Numer przesyłki" in buyer-facing and status text |
| Carrier | Przewoźnik | |
| Delivery method | Metoda dostawy | the buyer's chosen way of delivery on a sales channel |
| Routing (who ships a delivery method) | Przypisanie przewoźnika | plural "przypisania przewoźników"; never "routing" in Polish copy |
| Box (at the pack bench) | Karton | what the packer closes; the shipment it becomes is a "paczka" |
| Parcel locker | Automat paczkowy | "Paczkomat" only for InPost (brand) |
| Pickup point | Punkt odbioru | |
| Waybill | List przewozowy | the document; say "List przewozowy" only when the document is meant, otherwise "Numer przesyłki" |
| Dispatch | Nadanie | verb: nadaj |
| Fulfilment | Realizacja zamówienia | short form "realizacja" in tight space |
| Fulfilment task | Zadanie realizacji | |
| Pack bench | Stanowisko pakowania | |
| Packer | Pakowacz | |
| Box | Karton | the physical box a packer fills at the bench |
| Shelf | Półka | where a packer takes an item from or puts it back |
| Return | Zwrot | goods coming back |
| Refund | Zwrot pieniędzy | money going back; never just "zwrot" |
| Refunded / partially refunded | Zwrócono pieniądze / częściowo zwrócono pieniądze | the state of an order or its badge; never "zwrócone", which reads as goods sent back. "Zwrócono" alone only under a payment heading; "Zwrot części kwoty" for a partial refund in a tight badge |
| Disposition (of returned units) | Rozdysponowanie | deciding what happens to received units; a finished return is "rozdysponowany", never "rozliczony", which reads as payment |
| Restock | Przyjęcie na stan | |
| Stock | Stan magazynowy | |
| Unknown stock | Nieznany stan | we have no number; never "brak stanu", which reads as sold out |
| Inventory | Stany magazynowe | the area / module |
| Warehouse | Magazyn | a physical site, as in "Magazyn główny"; never the name of the module |
| Warehouse location | Lokalizacja magazynowa | |
| Reservation | Rezerwacja | |
| Hold | Wstrzymanie | verb: wstrzymaj |
| Blocklist (of buyers) | Czarna lista | the page is "Czarna lista kupujących"; one row is an "entry" / "wpis" |
| Fraud review | Weryfikacja nadużyć | the hold a blocklisted buyer's order waits in. `automation.json`, `bench.json` and the hold hint in `orders.json` still say "Risk review" / "weryfikacja ryzyka" |
| Ask to stop (cancel fulfilment work) | Przerwanie pracy | never "wstrzymanie", which is a hold |
| Sales document | Dokument sprzedaży | invoice or receipt |
| Invoice | Faktura | |
| Correction invoice | Faktura korygująca | short form "korekta" in tight space |
| Receipt | Paragon | |
| Fiscal receipt | Paragon fiskalny | |
| Tax ID | NIP | Polish tax ID; generic "numer podatkowy" for foreign buyers |
| VAT rate | Stawka VAT | |
| Gross / net | Brutto / netto | |
| Price change | Zmiana ceny | |
| Pricing rule | Reguła cenowa | |
| Attribute rule | Reguła atrybutów | an operator rule that fills a marketplace parameter |
| Category | Kategoria | |
| Attribute | Atrybut | |
| Variant axis | Cecha wariantu | what tells the variants of a product apart (colour, size); in a sentence "wybór" for the choice a buyer makes. Never "oś" in copy |
| Parameter | Parametr | marketplace category parameter |
| Mapping | Mapowanie | |
| Barcode | Kod kreskowy | EAN / GTIN on a product or variant |
| Link (a shop product to a variant) | Połącz | the undo is "Rozłącz"; the state is "Połączone". A pair before an approval is "para", never "mapowanie" |
| Unclear (a match) | Niejasne | a product in the shop matches the catalogue, and linking it could be wrong |
| Catalog product | Produkt z katalogu | a marketplace's own product record a barcode can match, e.g. "produkt z katalogu Allegro" |
| Sync | Synchronizacja | verb: synchronizuj |
| Job | Zadanie w tle | background job; never shortened to bare "zadanie", which means the fulfilment task |
| Webhook | Webhook | |
| Automation | Automatyzacja | |
| Needs attention | Wymaga uwagi | |
| Draft | Szkic | |
| Publish | Opublikuj | |
| Bulk | Zbiorczo | "Edycja zbiorcza", "Publikacja zbiorcza" |
| Batch issuing | Wystawianie zbiorcze | sales documents issued together on a schedule |
| Batch | Partia | one group of documents a run issues, as in "Następna partia" |
| Run (of a batch) | Uruchomienie | "Uruchom teraz", "Historia uruchomień" |
| Queue | Kolejka | orders waiting for the next batch |
| Schedule | Harmonogram | |
| Reconnect (a connection) | Odnów połączenie | the connection needs its credentials again |
| Settings | Ustawienia | |
| Sign in / sign out | Zaloguj się / Wyloguj się | |
| Language | Język | |

## Never in copy

Words that describe how OpenLinker is built, not what the operator does. `check-ui-vocabulary` bans the English ones; the Polish counterparts are not machine-checked, so reviewers watch for them.

| English (banned) | Polish counterpart (banned) |
|---|---|
| authority | autorytet |
| phase | faza |
| holder | posiadacz |
| gateway | bramka |
| posture | postawa |
