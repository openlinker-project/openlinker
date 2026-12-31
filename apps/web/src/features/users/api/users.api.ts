import type {
  ApproveUserInput,
  CreateUserRequest,
  CreateUserResponse,
  PackerListResponse,
  UpdatePackStationLabelInput,
  UserListFilters,
  UserListResponse,
} from './users.types';

interface ApiRequest {
  <T>(path: string, init?: RequestInit): Promise<T>;
}

export interface UsersApi {
  list: (filters?: UserListFilters) => Promise<UserListResponse>;
  /** `POST /users` (#3456) — admin only; the account must change its password at first sign-in. */
  create: (input: CreateUserRequest) => Promise<CreateUserResponse>;
  /** `GET /users/packers` (#3340) — admin+operator, minimal roster. */
  listPackers: () => Promise<PackerListResponse>;
  approve: (userId: string, input: ApproveUserInput) => Promise<void>;
  reject: (userId: string) => Promise<void>;
  updateRole: (userId: string, input: { role: string }) => Promise<void>;
  /** `PATCH /users/:id/pack-station-label` (#3404) — admin only. */
  updatePackStationLabel: (userId: string, input: UpdatePackStationLabelInput) => Promise<void>;
  /** `null` is all of them, also the ones added later. */
  updatePackSalesSpaces: (userId: string, salesSpaceIds: string[] | null) => Promise<void>;
  deactivate: (userId: string) => Promise<void>;
  reactivate: (userId: string) => Promise<void>;
  delete: (userId: string) => Promise<void>;
}

function buildQuery(filters?: UserListFilters): string {
  const params = new URLSearchParams();
  if (filters?.status) params.set('status', filters.status);
  if (filters?.page !== undefined) params.set('page', String(filters.page));
  if (filters?.pageSize !== undefined) params.set('pageSize', String(filters.pageSize));
  const q = params.toString();
  return q.length > 0 ? `?${q}` : '';
}

export function createUsersApi(request: ApiRequest): UsersApi {
  return {
    list(filters): Promise<UserListResponse> {
      return request<UserListResponse>(`/users${buildQuery(filters)}`);
    },
    create(input): Promise<CreateUserResponse> {
      return request<CreateUserResponse>('/users', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    listPackers(): Promise<PackerListResponse> {
      return request<PackerListResponse>('/users/packers');
    },
    approve(userId, input): Promise<void> {
      return request<void>(`/users/${userId}/approve`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    reject(userId): Promise<void> {
      return request<void>(`/users/${userId}/reject`, {
        method: 'POST',
      });
    },
    updateRole(userId, input): Promise<void> {
      return request<void>(`/users/${userId}/role`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      });
    },
    updatePackStationLabel(userId, input): Promise<void> {
      return request<void>(`/users/${userId}/pack-station-label`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      });
    },
    updatePackSalesSpaces(userId, salesSpaceIds): Promise<void> {
      return request<void>(`/users/${userId}/pack-sales-spaces`, {
        method: 'PATCH',
        body: JSON.stringify({ salesSpaceIds }),
      });
    },
    deactivate(userId): Promise<void> {
      return request<void>(`/users/${userId}/deactivate`, {
        method: 'POST',
      });
    },
    reactivate(userId): Promise<void> {
      return request<void>(`/users/${userId}/reactivate`, {
        method: 'POST',
      });
    },
    delete(userId): Promise<void> {
      return request<void>(`/users/${userId}`, {
        method: 'DELETE',
      });
    },
  };
}
