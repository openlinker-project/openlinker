import type { RouteObject } from 'react-router-dom';
import type { RouteCrumbHandle } from '../nav-registry.types';

const ordersListCrumb: RouteCrumbHandle = {
  crumb: { group: 'sales', page: 'orders' },
};
const failedOrdersCrumb: RouteCrumbHandle = {
  crumb: { group: 'sales', page: 'failedOrders' },
};
const dispatchRiskCrumb: RouteCrumbHandle = {
  crumb: { group: 'sales', page: 'dispatchRisk' },
};
const paymentKindsCrumb: RouteCrumbHandle = {
  crumb: { group: 'sales', page: 'paymentKinds' },
};
const buyerMessagesCrumb: RouteCrumbHandle = {
  crumb: { group: 'sales', page: 'buyerMessages' },
};
const orderDetailCrumb: RouteCrumbHandle = {
  crumb: { group: 'sales', page: 'order' },
};

export const ordersRoute: RouteObject = {
  path: 'orders',
  children: [
    {
      index: true,
      handle: ordersListCrumb,
      lazy: async () => {
        const { OrdersListPage } = await import('../../pages/orders/orders-list-page');
        return { Component: OrdersListPage };
      },
    },
    {
      path: 'failed',
      handle: failedOrdersCrumb,
      lazy: async () => {
        const { FailedOrdersPage } = await import('../../pages/orders/failed-orders-page');
        return { Component: FailedOrdersPage };
      },
    },
    {
      // Must stay AHEAD of the `:internalOrderId` param route below, or it is
      // swallowed as an order id.
      path: 'dispatch-risk',
      handle: dispatchRiskCrumb,
      lazy: async () => {
        const { DispatchRiskPage } = await import('../../pages/orders/dispatch-risk-page');
        return { Component: DispatchRiskPage };
      },
    },
    {
      // #3775 - static path, so it must stay AHEAD of `:internalOrderId` too.
      path: 'payments',
      handle: paymentKindsCrumb,
      lazy: async () => {
        const { PaymentKindsPage } = await import('../../pages/orders/payment-kinds-page');
        return { Component: PaymentKindsPage };
      },
    },
    {
      // Ahead of `:internalOrderId` for the same reason as `dispatch-risk`.
      path: 'messages',
      handle: buyerMessagesCrumb,
      lazy: async () => {
        const { BuyerMessagesPage } = await import('../../pages/orders/buyer-messages-page');
        return { Component: BuyerMessagesPage };
      },
    },
    {
      path: ':internalOrderId',
      handle: orderDetailCrumb,
      lazy: async () => {
        const { OrderDetailPage } = await import('../../pages/orders/order-detail-page');
        return { Component: OrderDetailPage };
      },
    },
  ],
};
