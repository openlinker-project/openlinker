/**
 * Shopify Admin GraphQL client for the RMA e2e (#4624).
 *
 * Plays the shop's own side of a return: creates a paid, fulfilled order, opens
 * or approves a return, reads stock. Reads `SHOPIFY_STORE_DOMAIN`,
 * `SHOPIFY_CLIENT_ID` and `SHOPIFY_CLIENT_SECRET` from the environment
 * (`apps/e2e/.env`, gitignored) and exchanges them for a token by the client
 * credentials grant. Nothing secret is logged.
 *
 * @module apps/e2e/src/api
 */

const API_VERSION = process.env.SHOPIFY_API_VERSION ?? '2025-10';

export interface ShopifyAdminConfig {
  domain: string;
  clientId: string;
  clientSecret: string;
}

/** The config from the environment, or `null` when the run has no Shopify store. */
export function shopifyAdminConfigFromEnv(): ShopifyAdminConfig | null {
  const domain = process.env.SHOPIFY_STORE_DOMAIN;
  const clientId = process.env.SHOPIFY_CLIENT_ID;
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET;
  if (!domain || !clientId || !clientSecret) {
    return null;
  }
  return { domain, clientId, clientSecret };
}

/** Dev-store variants and locations the RMA specs order and stock against. */
export interface ShopifyFixtures {
  mugVariant: string;
  tshirtMVariant: string;
  stockedLocation: string;
  /** A location the T-shirt has no stock row at. */
  emptyLocation: string;
}

/**
 * The fixture gids from `SHOPIFY_E2E_MUG_VARIANT_GID`, `SHOPIFY_E2E_TSHIRT_M_VARIANT_GID`,
 * `SHOPIFY_E2E_STOCKED_LOCATION_GID` and `SHOPIFY_E2E_EMPTY_LOCATION_GID`, or `null`
 * when any is missing: they belong to one store, so a spec skips rather than guessing.
 */
export function shopifyFixturesFromEnv(): ShopifyFixtures | null {
  const mugVariant = process.env.SHOPIFY_E2E_MUG_VARIANT_GID;
  const tshirtMVariant = process.env.SHOPIFY_E2E_TSHIRT_M_VARIANT_GID;
  const stockedLocation = process.env.SHOPIFY_E2E_STOCKED_LOCATION_GID;
  const emptyLocation = process.env.SHOPIFY_E2E_EMPTY_LOCATION_GID;
  if (!mugVariant || !tshirtMVariant || !stockedLocation || !emptyLocation) {
    return null;
  }
  return { mugVariant, tshirtMVariant, stockedLocation, emptyLocation };
}

export class ShopifyAdmin {
  private token: string | null = null;

  constructor(private readonly config: ShopifyAdminConfig) {}

  async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const response = await fetch(
      `https://${this.config.domain}/admin/api/${API_VERSION}/graphql.json`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Access-Token': await this.accessToken(),
        },
        body: JSON.stringify({ query, variables }),
      }
    );
    const body = (await response.json()) as { data?: T; errors?: unknown };
    if (!response.ok || body.errors !== undefined || body.data === undefined) {
      throw new Error(
        `Shopify Admin GraphQL failed: HTTP ${response.status} ${JSON.stringify(body.errors ?? body)}`
      );
    }
    return body.data;
  }

  /** A paid order for these variants, fulfilled, so the buyer can return it. */
  async createFulfilledOrder(
    lines: Array<{ variantId: string; quantity: number }>,
    amount: string
  ): Promise<{ id: string; name: string }> {
    const created = await this.graphql<{
      orderCreate: {
        order: { id: string; name: string } | null;
        userErrors: Array<{ message: string }>;
      };
    }>(
      `mutation($o: OrderCreateOrderInput!) {
        orderCreate(order: $o, options: { sendReceipt: false, inventoryBehaviour: DECREMENT_OBEYING_POLICY }) {
          order { id name } userErrors { message }
        }
      }`,
      {
        o: {
          lineItems: lines,
          financialStatus: 'PAID',
          transactions: [
            {
              kind: 'SALE',
              status: 'SUCCESS',
              gateway: 'manual',
              amountSet: { shopMoney: { amount, currencyCode: 'PLN' } },
            },
          ],
          email: 'rma-e2e-buyer@example.com',
          shippingAddress: TEST_ADDRESS,
          billingAddress: TEST_ADDRESS,
        },
      }
    );
    const order = created.orderCreate.order;
    if (order === null) {
      throw new Error(`orderCreate refused: ${JSON.stringify(created.orderCreate.userErrors)}`);
    }

    const fulfillmentOrders = await this.graphql<{
      order: { fulfillmentOrders: { nodes: Array<{ id: string }> } };
    }>(`query($id: ID!) { order(id: $id) { fulfillmentOrders(first: 5) { nodes { id } } } }`, {
      id: order.id,
    });
    for (const node of fulfillmentOrders.order.fulfillmentOrders.nodes) {
      await this.graphql(
        `mutation($f: FulfillmentInput!) { fulfillmentCreate(fulfillment: $f) { userErrors { message } } }`,
        {
          f: {
            lineItemsByFulfillmentOrder: [{ fulfillmentOrderId: node.id }],
            notifyCustomer: false,
          },
        }
      );
    }
    return order;
  }

  /** On-hand units of a variant at one location, or `null` when it is not stocked there. */
  async available(variantId: string, locationId: string): Promise<number | null> {
    const read = await this.graphql<{
      productVariant: {
        inventoryItem: { inventoryLevel: { quantities: Array<{ quantity: number }> } | null };
      };
    }>(
      `query($v: ID!, $l: ID!) { productVariant(id: $v) { inventoryItem {
        inventoryLevel(locationId: $l) { quantities(names: ["available"]) { quantity } } } } }`,
      { v: variantId, l: locationId }
    );
    const level = read.productVariant.inventoryItem.inventoryLevel;
    return level === null ? null : level.quantities[0]?.quantity ?? null;
  }

  /** The buyer asks to return every fulfilled unit of the first line. Returns the return gid. */
  async requestReturn(orderId: string, reason = 'UNWANTED'): Promise<string> {
    const lines = await this.graphql<{
      returnableFulfillments: {
        nodes: Array<{
          returnableFulfillmentLineItems: {
            nodes: Array<{ fulfillmentLineItem: { id: string }; quantity: number }>;
          };
        }>;
      };
    }>(
      `query($id: ID!) { returnableFulfillments(orderId: $id, first: 5) { nodes {
        returnableFulfillmentLineItems(first: 10) { nodes { fulfillmentLineItem { id } quantity } } } } }`,
      { id: orderId }
    );
    const line = lines.returnableFulfillments.nodes[0]?.returnableFulfillmentLineItems.nodes[0];
    if (line === undefined) {
      throw new Error(`order ${orderId} has nothing returnable`);
    }
    const requested = await this.graphql<{
      returnRequest: { return: { id: string } | null; userErrors: Array<{ message: string }> };
    }>(
      `mutation($i: ReturnRequestInput!) { returnRequest(input: $i) { return { id } userErrors { message } } }`,
      {
        i: {
          orderId,
          returnLineItems: [
            {
              fulfillmentLineItemId: line.fulfillmentLineItem.id,
              quantity: line.quantity,
              returnReason: reason,
            },
          ],
        },
      }
    );
    if (requested.returnRequest.return === null) {
      throw new Error(
        `returnRequest refused: ${JSON.stringify(requested.returnRequest.userErrors)}`
      );
    }
    return requested.returnRequest.return.id;
  }

  /** Approves a requested return in Shopify (the merchant clicking Approve). */
  async approveReturn(returnId: string): Promise<void> {
    const approved = await this.graphql<{
      returnApproveRequest: { userErrors: Array<{ message: string }> };
    }>(
      `mutation($input: ReturnApproveRequestInput!) { returnApproveRequest(input: $input) { userErrors { message } } }`,
      { input: { id: returnId } }
    );
    if (approved.returnApproveRequest.userErrors.length > 0) {
      throw new Error(
        `returnApproveRequest refused: ${JSON.stringify(approved.returnApproveRequest.userErrors)}`
      );
    }
  }

  /** Cancels an open return in Shopify (`returnCancel`). */
  async cancelReturn(returnId: string): Promise<void> {
    const cancelled = await this.graphql<{
      returnCancel: { userErrors: Array<{ message: string }> };
    }>(`mutation($id: ID!) { returnCancel(id: $id) { userErrors { message } } }`, { id: returnId });
    if (cancelled.returnCancel.userErrors.length > 0) {
      throw new Error(`returnCancel refused: ${JSON.stringify(cancelled.returnCancel.userErrors)}`);
    }
  }

  async returnStatus(returnId: string): Promise<string> {
    const read = await this.graphql<{ return: { status: string } }>(
      `query($id: ID!) { return(id: $id) { status } }`,
      { id: returnId }
    );
    return read.return.status;
  }

  private async accessToken(): Promise<string> {
    if (this.token !== null) {
      return this.token;
    }
    const response = await fetch(`https://${this.config.domain}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        grant_type: 'client_credentials',
      }),
    });
    if (!response.ok) {
      throw new Error(`Shopify token exchange failed: HTTP ${response.status}`);
    }
    this.token = ((await response.json()) as { access_token: string }).access_token;
    return this.token;
  }
}

const TEST_ADDRESS = {
  firstName: 'Anna',
  lastName: 'Testowa',
  address1: 'ul. Długa 1',
  city: 'Kraków',
  zip: '31-147',
  countryCode: 'PL',
};
