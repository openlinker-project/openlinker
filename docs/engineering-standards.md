# Engineering Standards

This document defines coding standards, naming conventions, and best practices for the OpenLinker project.

## Table of Contents

1. [Languages & Frameworks](#languages--frameworks)
2. [Naming Conventions](#naming-conventions)
3. [Project Structure](#project-structure)
4. [Coding Standards](#coding-standards)
5. [Testing Standards](#testing-standards)
6. [Git Workflow](#git-workflow)
7. [Code Review Guidelines](#code-review-guidelines)

---

## Languages & Frameworks

### Primary Stack

- **Language**: TypeScript (strict mode)
- **Framework**: NestJS
- **Runtime**: Node.js (LTS version)
- **Package Manager**: pnpm
- **Monorepo**: pnpm workspaces

### TypeScript Configuration

All TypeScript projects must use strict mode:

```json
{
  "compilerOptions": {
    "strict": true,
    "noImplicitAny": true,
    "strictNullChecks": true,
    "strictFunctionTypes": true,
    "strictBindCallApply": true,
    "strictPropertyInitialization": true,
    "noImplicitThis": true,
    "alwaysStrict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noImplicitReturns": true,
    "noFallthroughCasesInSwitch": true
  }
}
```

---

## Naming Conventions

### Files and Folders

#### Domain Layer Files

- **Entities**: `*.entity.ts` (e.g., `product.entity.ts`)
- **Value Objects**: `*.vo.ts` (e.g., `money.vo.ts`)
- **Domain Services**: `*.domain-service.ts` (e.g., `product-mapping.domain-service.ts`)
- **Domain Events**: `*.event.ts` (e.g., `product-created.event.ts`)
- **Ports (Interfaces)**: `*.port.ts` (e.g., `inventory-master.port.ts`) - interface definition only
- **Port sub-capabilities**: `*.capability.ts` (e.g., `offer-creator.capability.ts`) - optional capability interface + co-located `is{Capability}` type-guard. Used when a port has optional methods that can be extracted as distinct composable capabilities; lives under `domain/ports/capabilities/`.
- **Types**: `*.types.ts` (e.g., `product.types.ts`) - type definitions, plus the narrow **pure-rule** exception below

#### Application Layer Files

- **Use Cases**: `*.use-case.ts` (e.g., `sync-product.use-case.ts`)
- **Service Interfaces**: `*.service.interface.ts` (e.g., `product-sync.service.interface.ts`)
- **Application Services**: `*.service.ts` (e.g., `product-sync.service.ts`) - implements interface from `*.service.interface.ts`
- **DTOs**: `*.dto.ts` (e.g., `product-sync.dto.ts`)
- **Types**: `*.types.ts` (e.g., `product.types.ts`) - type definitions, plus the narrow **pure-rule** exception below

#### Infrastructure Layer Files

- **ORM Entities**: `*.orm-entity.ts` (e.g., `product.orm-entity.ts`)
- **Repositories**: `*.repository.ts` (e.g., `product.repository.ts`)
- **Adapter Interfaces**: `*.adapter.interface.ts` (e.g., `prestashop-inventory-master.adapter.interface.ts`) - interface definition only (if needed)
- **Adapters**: `*.adapter.ts` (e.g., `prestashop-inventory-master.adapter.ts`) - implements port interface. `*.reader.ts` is an accepted variant for a read-only implementation of a `*ReaderPort` (e.g. `empty-reservation-ledger.reader.ts`), where the suffix names what the file is rather than the pattern it follows.
- **Mappers**: `*.mapper.ts` (e.g., `product.mapper.ts`)
- **Types**: `*.types.ts` (e.g., `adapter.types.ts`) - type definitions, plus the narrow **pure-rule** exception below

#### Interface Layer Files

- **Controllers**: `*.controller.ts` (e.g., `product.controller.ts`)
- **Request DTOs**: `create-*.dto.ts`, `update-*.dto.ts` (e.g., `create-product.dto.ts`)
- **Response DTOs**: `*-response.dto.ts` (e.g., `product-response.dto.ts`)
- **Event Handlers**: `*-event.handler.ts` (e.g., `product-event.handler.ts`)

##### The pure-rule exception to "types only" (#2231)

A `*.types.ts` file MAY export runtime functions when all of the following hold. Anything else belongs in a service, a domain service, or a plainly-named module.

1. **Pure.** No I/O, no injected dependency, no framework import, no mutation of its arguments - a function of its inputs alone.
2. **It IS the rule for the type it sits with.** Coercing an untyped value into the type, normalising it, partitioning it, or deriving a value from it. Not a use case that happens to take the type as a parameter.
3. **Both halves change together.** Adding a member to the union means editing the function in the same commit - which is the point: splitting them across two files invites a consumer to restate the rule instead, and then there are two rules.

The pattern is already the repo's practice in four places, and this entry records it rather than introducing it: `pricing-rule.types.ts` (`readPricingRule` / `applyPricingRule`), `stock-safety-buffer.types.ts` (`readStockSafetyBuffer` / `applyStockSafetyBuffer`), `offer-lifecycle.types.ts` (`resolveOfferLifecycle`) and `offer-validation-problem.types.ts` (`readValidationProblems` / `splitOfferValidationProblems`). The alternative - a `*.rules.ts` beside every `*.types.ts` - was rejected as a file per type with nothing else in it.

A function that grows a dependency has outgrown the exception: move it, do not widen this.

#### Test Files

- **Unit Tests**: `*.spec.ts` (e.g., `product.service.spec.ts`)
- **Integration Tests**: `*.int-spec.ts` (e.g., `product.int-spec.ts`) — see [Testing Guide](./testing-guide.md) for the harness pattern
- **E2E Tests**: `*.e2e-spec.ts` (e.g., `product.e2e-spec.ts`)

### Class Names

#### Ports (Interfaces)

- Pattern: `{Capability}Port`
- Examples:
  - `InventoryMasterPort`
  - `OrderProcessorManagerPort`
  - `PricingAuthorityPort`

#### Adapters

- Pattern: `{System}{Capability}Adapter`
- Examples:
  - `PrestashopInventoryMasterAdapter`
  - `PrestashopOrderProcessorAdapter`
  - `AllegroOfferManagerAdapter`
  - `AllegroOrderSourceAdapter`

#### Domain Entities

- Pattern: `{EntityName}` (PascalCase)
- Examples:
  - `Product`
  - `Order`
  - `Inventory`

#### Services

- Pattern: `{Purpose}Service` (PascalCase)
- **Requirement**: Services must always implement an interface
- Interface pattern: `I{Purpose}Service` (e.g., `IProductSyncService`)
- Examples:
  - `ProductSyncService` implements `IProductSyncService`
  - `InventorySyncService` implements `IInventorySyncService`
  - `OrderSyncService` implements `IOrderSyncService`

#### Controllers

- Pattern: `{Resource}Controller` (PascalCase)
- Examples:
  - `ProductController`
  - `OrderController`
  - `InventoryController`

### Variables and Functions

- **Variables**: `camelCase` (e.g., `productId`, `orderStatus`)
- **Functions**: `camelCase` (e.g., `getProduct()`, `syncInventory()`)
- **Constants**: `UPPER_SNAKE_CASE` (e.g., `MAX_RETRY_ATTEMPTS`, `DEFAULT_PAGE_SIZE`)
- **Private members**: Prefix with `_` if needed for clarity (e.g., `_privateField`)

### Interfaces and Types

- **Interfaces**: `PascalCase` (e.g., `Product`, `OrderCreate`, `IProductSyncService`)
- **Types**: `PascalCase` (e.g., `OrderStatus`, `ProductFilter`)
- **Requirement**: Types must be defined in separate files (`*.types.ts`)
- **Requirement**: Interface definitions and implementations must be in separate files

---

## Project Structure

### Standard Module Structure

Each domain module follows this structure:

```
{domain}/
├── domain/                          # Domain Layer (Pure Business Logic)
│   ├── entities/                    # Domain Entities / Aggregates
│   │   ├── product.entity.ts
│   │   └── product-variant.entity.ts
│   ├── value-objects/               # Value Objects
│   │   ├── money.vo.ts
│   │   └── sku.vo.ts
│   ├── domain-services/             # Domain Services
│   │   └── product-mapping.service.ts
│   ├── domain-events/               # Domain Events
│   │   └── product-created.event.ts
│   └── ports/                       # Ports (Interfaces)
│       ├── inventory-master.port.ts
│       └── order-processor-manager.port.ts
│
├── application/                     # Application Layer (Use Cases)
│   ├── use-cases/                   # Use Case Implementations
│   │   ├── sync-product.use-case.ts
│   │   └── map-product.use-case.ts
│   ├── services/                     # Application Services
│   │   └── product-sync.service.ts
│   └── dto/                         # Application DTOs
│       ├── product-sync.dto.ts
│       └── product-mapping.dto.ts
│
├── infrastructure/                  # Infrastructure Layer
│   ├── persistence/                 # Database
│   │   ├── entities/                # TypeORM Entities
│   │   │   └── product.orm-entity.ts
│   │   └── repositories/            # Repository Implementations
│   │       └── product.repository.ts
│   ├── adapters/                    # External Adapters
│   │   ├── prestashop-inventory-master.adapter.ts
│   │   └── prestashop-order-processor.adapter.ts
│   └── mappers/                     # Data Mappers
│       └── product.mapper.ts
│
└── interfaces/                      # Interface Layer
    ├── http/                        # HTTP Controllers
    │   ├── product.controller.ts
    │   └── product.controller.spec.ts
    ├── events/                      # Event Handlers
    │   └── product-event.handler.ts
    └── dto/                         # Request/Response DTOs
        ├── create-product.dto.ts
        └── product-response.dto.ts
```

### NestJS Module Structure

```typescript
// {domain}.module.ts
@Module({
  imports: [
    TypeOrmModule.forFeature([DomainOrmEntity]),
    // Other modules
  ],
  controllers: [DomainController],
  providers: [
    // Application services
    DomainService,
    // Use cases
    SyncDomainUseCase,
    // Repositories
    DomainRepository,
    // Adapters (if applicable)
    PrestashopDomainAdapter,
    {
      provide: DomainPort,
      useClass: PrestashopDomainAdapter,
    },
  ],
  exports: [DomainService, DomainPort],
})
export class DomainModule {}
```

---

## Coding Standards

### File Headers

**All source files must include a header comment** describing the purpose and context of the file.

✅ **Good**:
```typescript
/**
 * Identifier Mapping Service
 *
 * Provides centralized identifier mapping between external platform identifiers
 * (e.g., PrestaShop product ID, Allegro order ID) and internal OpenLinker identifiers.
 * Ensures all entities in the system have unique internal identifiers from a single
 * unified seed, regardless of their origin platform.
 *
 * @module application/services
 * @see {@link IdentifierMappingPort} for the port interface
 * @see {@link IdentifierMappingRepository} for persistence implementation
 */
```

**Header Requirements**:
- **Purpose**: Brief description of what the file does
- **Context**: Additional context about the file's role in the system
- **Module path** (optional): `@module` tag indicating the module path
- **Related files** (optional): `@see` tags linking to related interfaces, implementations, or documentation

**Header Format**:
```typescript
/**
 * {File Purpose}
 *
 * {Detailed description of the file's purpose and context.}
 * {Additional context if needed.}
 *
 * @module {module/path} (optional)
 * @see {@link RelatedClass} for related functionality (optional)
 */
```

**Examples by Layer**:

**Domain Entity**:
```typescript
/**
 * Identifier Mapping Domain Entity
 *
 * Represents a mapping between an external platform identifier and an internal
 * OpenLinker identifier. This is a core domain entity used across all adapters
 * to maintain consistent identity across platforms.
 *
 * @module domain/entities
 */
```

**Port Interface**:
```typescript
/**
 * Identifier Mapping Port
 *
 * Defines the contract for identifier mapping operations. Implemented by
 * IdentifierMappingService to provide identifier translation capabilities.
 *
 * @module domain/ports
 */
```

**Service Implementation**:
```typescript
/**
 * Identifier Mapping Service
 *
 * Implements identifier mapping operations, providing get-or-create semantics
 * for internal identifiers and bidirectional mapping between external and
 * internal identifiers.
 *
 * @module application/services
 * @implements {IIdentifierMappingService}
 */
```

**Controller**:
```typescript
/**
 * Product Controller
 *
 * HTTP REST API endpoints for product operations. Handles request validation,
 * delegates to application services, and formats responses.
 *
 * @module interfaces/http
 */
```

### Dependency Injection

**Always use dependency injection** instead of static calls or direct instantiation.

✅ **Good**:
```typescript
@Injectable()
export class ProductSyncService {
  constructor(
    private readonly inventoryMaster: InventoryMasterPort,
    private readonly logger: Logger,
  ) {}

  async syncProduct(productId: string) {
    const inventory = await this.inventoryMaster.getInventory(productId);
    // ...
  }
}
```

❌ **Bad**:
```typescript
export class ProductSyncService {
  async syncProduct(productId: string) {
    const adapter = new PrestashopAdapter(); // Direct instantiation
    const inventory = await adapter.getInventory(productId);
  }
}
```

### Service Interface Implementation

**Services must always implement an interface** to ensure testability and loose coupling. **Interface and implementation must be in separate files.**

✅ **Good**:
```typescript
// application/interfaces/product-sync.service.interface.ts
export interface IProductSyncService {
  syncProduct(productId: string): Promise<void>;
}

// application/services/product-sync.service.ts
import { IProductSyncService } from '../interfaces/product-sync.service.interface';

@Injectable()
export class ProductSyncService implements IProductSyncService {
  constructor(
    private readonly inventoryMaster: InventoryMasterPort,
    private readonly logger: Logger,
  ) {}

  async syncProduct(productId: string): Promise<void> {
    const inventory = await this.inventoryMaster.getInventory(productId);
    // ...
  }
}
```

❌ **Bad**:
```typescript
@Injectable()
export class ProductSyncService {
  // ❌ No interface implementation
  async syncProduct(productId: string) {
    // ...
  }
}
```

**Two clarifications (#712):**

1. **Implementing a capability `*Port` satisfies the rule.** A service that adapts a domain port — e.g. `RedisSyncLockService implements SyncLockPort`, `SyncJobQueueService implements SyncJobQueuePort` — already codes against an interface and is injected via a Symbol token. It does **not** also need a redundant parallel `I{Name}Service`; the port *is* its contract.
2. **The interface file may live in `application/interfaces/` or be colocated in `application/services/`.** Both conventions are in use across contexts; either location is accepted (the file just has to exist for the service it backs).

**Enforcement.** `scripts/check-service-interfaces.mjs` (run from `pnpm lint` via `pnpm check:invariants`) asserts that every `libs/core/src/**/application/services/*.service.ts` declares an `implements` clause referencing either an `I*Service` with a sibling `*.service.interface.ts` (in either location above) or a `*Port`. It fails the build with a `file` + reason on any regression.

### Type Definitions in Separate Files

**All types must be defined in separate files** (`*.types.ts`). Types should not be defined inline in service, entity, or other implementation files.

✅ **Good**:
```typescript
// application/types/product-sync.types.ts
export const ProductSyncStatusValues = ['pending', 'syncing', 'completed', 'failed'] as const;
export type ProductSyncStatus = (typeof ProductSyncStatusValues)[number];

export interface ProductSyncOptions {
  forceUpdate: boolean;
  skipMapping: boolean;
}

// application/services/product-sync.service.ts
import { ProductSyncStatus, ProductSyncOptions } from '../types/product-sync.types';

@Injectable()
export class ProductSyncService implements IProductSyncService {
  async syncProduct(productId: string, options?: ProductSyncOptions): Promise<ProductSyncStatus> {
    // ...
  }
}
```

❌ **Bad**:
```typescript
// application/services/product-sync.service.ts
@Injectable()
export class ProductSyncService implements IProductSyncService {
  // ❌ Types defined inline
  type ProductSyncStatus = 'pending' | 'syncing' | 'completed' | 'failed';
  
  async syncProduct(productId: string): Promise<ProductSyncStatus> {
    // ...
  }
}
```

### Union Types: `as const` Pattern (Default)

**For domain constants, status values, and enumerated types, use the `as const` + union type pattern instead of TypeScript enums.**

**Why:**
- **No runtime artifact**: Unions don't emit JavaScript, reducing bundle size
- **Clean wire format**: APIs/events/DB store strings → unions map cleanly
- **Easier across boundaries**: Importing a union type doesn't pull in runtime objects
- **Avoid enum quirks**: No numeric enum reverse-mapping, nominal typing issues, or special runtime behavior
- **Modern default**: Industry standard in 2025 for domain constants that cross API/event/DB boundaries

**Pattern:**
```typescript
// domain/types/capability.types.ts

/**
 * Capability values
 * 
 * Runtime array of all valid capability values. Used for validation,
 * Swagger documentation, and UI dropdowns.
 */
export const CapabilityValues = [
  'ProductMaster',
  'InventoryMaster',
  'OrderProcessorManager',
  'OrderSource',
  'OfferManager',
] as const;

/**
 * Capability type
 * 
 * Derived union type from CapabilityValues. Provides type safety
 * without runtime overhead.
 */
export type Capability = (typeof CapabilityValues)[number];
```

**Usage:**
```typescript
// Type checking
function processCapability(capability: Capability): void {
  // TypeScript knows capability is one of the valid values
}

// Runtime validation
function isValidCapability(value: string): value is Capability {
  return CapabilityValues.includes(value as Capability);
}

// Swagger/API documentation
@ApiProperty({ enum: CapabilityValues })
capability: Capability;
```

✅ **Good**:
```typescript
// domain/types/connection-status.types.ts
export const ConnectionStatusValues = ['active', 'disabled', 'error'] as const;
export type ConnectionStatus = (typeof ConnectionStatusValues)[number];

// domain/types/job-status.types.ts
export const JobStatusValues = ['queued', 'running', 'succeeded', 'failed'] as const;
export type JobStatus = (typeof JobStatusValues)[number];
```

❌ **Bad**:
```typescript
// ❌ TypeScript enum (avoid for domain constants)
export enum ConnectionStatus {
  Active = 'active',
  Disabled = 'disabled',
  Error = 'error',
}

// ❌ Inline union without runtime array
export type ConnectionStatus = 'active' | 'disabled' | 'error';
// Missing: No runtime array for validation/Swagger
```

**When to use enums (exception):**
- Only when it materially reduces friction (e.g., heavy NestJS Swagger usage)
- Must be documented with a short comment explaining why enum was chosen
- Never use numeric enums
- Never use `const enum` (unless fully controlling the build pipeline and explicitly opting in)

**ESLint Recommendation** (optional enforcement):
```javascript
// eslint.config.mjs
export default [
  {
    rules: {
      "no-restricted-syntax": [
        "warn", // Start with warn, upgrade to error later
        { 
          selector: "TSEnumDeclaration", 
          message: "Avoid TS enums; use `as const` + union types per engineering standards." 
        }
      ]
    }
  }
];
```

### Interface and Implementation Separation

**Interface definitions and implementations must be in separate files.** This applies to:
- Service interfaces and implementations
- Port interfaces (ports are interfaces themselves, adapters are implementations)
- Adapter interfaces (if needed) and adapter implementations

#### Service Interfaces and Implementations

✅ **Good**:
```typescript
// application/interfaces/product-sync.service.interface.ts
export interface IProductSyncService {
  syncProduct(productId: string): Promise<void>;
}

// application/services/product-sync.service.ts
import { IProductSyncService } from '../interfaces/product-sync.service.interface';

@Injectable()
export class ProductSyncService implements IProductSyncService {
  async syncProduct(productId: string): Promise<void> {
    // Implementation
  }
}
```

❌ **Bad**:
```typescript
// application/services/product-sync.service.ts
// ❌ Interface and implementation in the same file
export interface IProductSyncService {
  syncProduct(productId: string): Promise<void>;
}

@Injectable()
export class ProductSyncService implements IProductSyncService {
  async syncProduct(productId: string): Promise<void> {
    // Implementation
  }
}
```

#### Port Interfaces and Adapter Implementations

✅ **Good**:
```typescript
// domain/ports/inventory-master.port.ts
// Port is an interface - contains only interface definition
export interface InventoryMasterPort {
  getInventory(productId: string): Promise<Inventory>;
  adjustInventory(adjustment: InventoryAdjustment): Promise<Inventory>;
}

// infrastructure/adapters/prestashop-inventory-master.adapter.ts
// Adapter implements the port - contains only implementation
import { InventoryMasterPort } from '../../domain/ports/inventory-master.port';

@Injectable()
export class PrestashopInventoryMasterAdapter implements InventoryMasterPort {
  async getInventory(productId: string): Promise<Inventory> {
    // Implementation
  }
  
  async adjustInventory(adjustment: InventoryAdjustment): Promise<Inventory> {
    // Implementation
  }
}
```

❌ **Bad**:
```typescript
// infrastructure/adapters/prestashop-inventory-master.adapter.ts
// ❌ Port interface defined in adapter file
export interface InventoryMasterPort {
  getInventory(productId: string): Promise<Inventory>;
}

@Injectable()
export class PrestashopInventoryMasterAdapter implements InventoryMasterPort {
  async getInventory(productId: string): Promise<Inventory> {
    // Implementation
  }
}
```

### Ports vs. Concrete Implementations

**Always code against ports (interfaces), never concrete implementations.**

✅ **Good**:
```typescript
@Injectable()
export class InventorySyncService {
  constructor(
    private readonly inventoryMaster: InventoryMasterPort, // Port interface
    private readonly integrationsService: IntegrationsService,
  ) {}

  async syncInventory(productId: string) {
    const inventory = await this.inventoryMaster.getInventory(productId);
    // ...
  }
}
```

❌ **Bad**:
```typescript
@Injectable()
export class InventorySyncService {
  constructor(
    private readonly prestashopAdapter: PrestashopAdapter, // Concrete implementation
  ) {}
}
```

### Repository Ports Pattern

**Application services must never depend on concrete infrastructure repositories.** They must depend on repository ports (interfaces) defined in the domain layer.

**Why:**
- Maintains proper dependency direction (application → domain, not application → infrastructure)
- Enables easy testing (mock the port interface)
- Allows swapping implementations (e.g., in-memory repository for tests)
- Follows Dependency Inversion Principle

**Pattern:**

1. **Define repository port in domain layer:**
   ```typescript
   // domain/ports/product-repository.port.ts
   import { Product } from '../entities/product.entity';
   
   export interface ProductRepositoryPort {
     findById(id: string): Promise<Product | null>;
     save(product: Product): Promise<Product>;
     // ... only methods needed by application services
     // Do NOT mirror TypeORM Repository<T> API - keep it minimal
   }
   ```

2. **Implement port in infrastructure layer:**
   ```typescript
   // infrastructure/persistence/repositories/product.repository.ts
   import { ProductRepositoryPort } from '@openlinker/core/products';
   
   @Injectable()
   export class ProductRepository implements ProductRepositoryPort {
     constructor(
       @InjectRepository(ProductOrmEntity)
       private readonly ormRepository: Repository<ProductOrmEntity>,
     ) {}
     
     async findById(id: string): Promise<Product | null> {
       const entity = await this.ormRepository.findOne({ where: { id } });
       return entity ? this.toDomain(entity) : null;
     }
     
     // Private mapping methods
     private toDomain(entity: ProductOrmEntity): Product { ... }
     private toOrm(product: Product): ProductOrmEntity { ... }
   }
   ```

3. **Inject port (not concrete class) in application service:**
   ```typescript
   // application/services/product.service.ts
   import { ProductRepositoryPort } from '@openlinker/core/products';
   
   @Injectable()
   export class ProductService {
     constructor(
       @Inject(PRODUCT_REPOSITORY_TOKEN)
       private readonly repository: ProductRepositoryPort, // ✅ Port interface
     ) {}
   }
   ```

4. **Bind in module with symbol token:**
   ```typescript
   // product.module.ts
   export const PRODUCT_REPOSITORY_TOKEN = Symbol('ProductRepositoryPort');
   
   @Module({
     providers: [
       ProductRepository,
       {
         provide: PRODUCT_REPOSITORY_TOKEN,
         useExisting: ProductRepository,
       },
     ],
   })
   ```
   
   **Why Symbol tokens?**
   - **Type-safe**: TypeScript can track token usage
   - **Refactor-safe**: Renaming Symbol constant updates all usages
   - **Collision-resistant**: Symbols are unique, preventing accidental token collisions
   - **Exported**: Token is exported from module for use in tests and other modules
   
   ❌ **Avoid string tokens:**
   ```typescript
   // ❌ Fragile: string literals can collide and are hard to refactor
   @Inject('ProductRepositoryPort')
   ```

   See [Symbol DI Token Re-export Convention](#symbol-di-token-re-export-convention) for the file-layout + barrel-export rules every context follows.

✅ **Good:**
```typescript
// Service depends on port interface
import { ProductRepositoryPort } from '@openlinker/core/products';

@Injectable()
export class ProductService {
  constructor(
    @Inject(PRODUCT_REPOSITORY_TOKEN)
    private readonly repository: ProductRepositoryPort, // ✅ Port
  ) {}
}
```

❌ **Bad:**
```typescript
// Service imports concrete infrastructure repository
import { ProductRepository } from '../infrastructure/persistence/repositories/product.repository';

@Injectable()
export class ProductService {
  constructor(
    private readonly repository: ProductRepository, // ❌ Concrete class
  ) {}
}
```

### When A Paginated Total Is Expensive (#2950)

**A paged read stops after its `LIMIT`. The `COUNT` beside it cannot stop at all.**

That is the whole rule, and everything below follows from it. `getManyAndCount()` is the obvious call, it is what a paged read reaches for by default, and for most reads it is right — so the question is not whether to use it but when it stops being free.

**When the filter is sargable — an indexed equality — the total is nearly free, and `getManyAndCount()` is correct.** The index answers both the page and the count.

**When it is not, the count scans the table however small the page is.** Check your own `WHERE` for these shapes:

| Shape | Example |
|---|---|
| jsonb containment | `rec."syncStatus" @> :filter::jsonb` |
| jsonb field extraction | `rec."orderSnapshot" ->> 'currency' = :c` |
| `ILIKE` / `LIKE` | `product.name ILIKE :search` |
| a function-wrapped column | `LOWER(customer.email) = :email` |

The measured evidence, from #2843 against a seeded `order_records`: under one identical predicate, the paged `SELECT ... LIMIT 20` averaged **0.256 ms** and the `COUNT(*)` beside it **39.6 ms** — **155x** — and at a million rows that count was **142 ms of a 149 ms request**, reading about 540 MB through the buffer pool per execution, so the cost lands application-wide rather than on one page.

**The remedy depends on which shape it is.**

For `ILIKE`, the count can be made sargable: a trigram index. This repository already does exactly that for `DestinationCategory.searchText` — a GIN `gin_trgm_ops` index on `DestinationCategory.searchText`, declared in a migration, with the search text diacritic-folded in application code and matched with `LIKE` rather than the `%` similarity operator, so correctness never depends on `pg_trgm` being installed.

For a jsonb containment there is no such trick at this scale, so the total moves to a **second stage** instead (#2944): the caller asks for the page and the total separately, and the page no longer waits.

**The shape a repository takes for that split**, from the five that have it (`order-record`, `offer-mapping`, `product`, `product-variant`, `customer-projection`):

```ts
private buildFilteredQuery(filters): SelectQueryBuilder<X>   // the predicate, once
async findMany(filters, pagination)      // rows AND total
async findManyRows(filters, pagination)  // the page alone
async countMany(filters)                 // the total alone - takes NO pagination
```

Where a repository layers a **second** builder over that base predicate, all three
methods start from the OUTER one. `offer-mapping` is the worked example: its
`buildFilteredQuery` deliberately omits the lifecycle narrowing so
`countByLifecycle` can partition the un-narrowed set, and `buildListQuery` adds it
back — so `countMany` starting from the inner builder would silently ignore a
filter the page applied, which is the first property below, broken.

Four properties are not negotiable.

- **The predicate is built once and shared.** Rows and total must select the same set, or the number describes something the page does not.
- **`countMany` takes no pagination, and no sort.** Neither can change a count, and an answer that depends on the filters alone is what makes it cacheable per filter combination — so paging through a result set never recomputes it.
- **`findMany` keeps whatever shape it already had.** Three of the five end in a single `getManyAndCount()` and still do, so `?withTotal=true` — the default, and every caller not yet migrated — emits exactly the statements it emitted before the split, on the one query runner it emitted them on. Recomposing a shipped read is a second, unmeasured change riding inside the first. Where a list never used `getManyAndCount` there is nothing to preserve and it may compose freely: `product` does, under `Promise.all`, because a joined alias in its `ORDER BY` makes TypeORM's `skip`/`take` miscount and it pages with raw `offset`/`limit`.

  Note what this does **not** claim. Read against the pinned `typeorm@0.3.17` rather than assumed: `getManyAndCount` awaits `executeEntitiesAndRawResults` and then `executeCountQuery`, unconditionally and sequentially — there is no short-page branch, and no `lazyCount` (the identifier does not exist in that version). **The count always runs.** That is the argument for moving it off the page's critical path, not against.
- **A caller that asks for rows only gets no total field — not `0`.** Over HTTP that is `?withTotal=false` omitting the key entirely; see `apps/api/src/common/dto/paginated-read-query.dto.ts`. Absence and "none matched" are different claims.

Rendering a total that arrives late is the frontend's half of this rule — see `docs/frontend-architecture.md` § Paginated Totals As A Second Stage, which covers the debounce, the cancellation, the delayed loader and the never-render-zero rule that make it an improvement rather than a regression.

### Symbol DI Token Re-export Convention

**Symbol tokens are used for every kind of DI binding** — repository ports, service interfaces, port interfaces, message-bus producers. The token-layout rule applies uniformly across all of them, not just repository ports.

**Rules (#595):**

1. **Every context owns a `<ctx>/<ctx>.tokens.ts` file.** All Symbol tokens for the context live there — `libs/core/src/inventory/inventory.tokens.ts`, `libs/core/src/listings/listings.tokens.ts`, etc.
2. **The context sub-barrel does `export * from './<ctx>.tokens';`** — never cherry-pick a subset. A new token added to `<ctx>.tokens.ts` is automatically available on `@openlinker/core/<ctx>`; the sub-barrel needs no second edit.
3. **External consumers import tokens only from the top-level barrel** `@openlinker/core/<ctx>`. Deep paths like `@openlinker/core/<ctx>/<ctx>.tokens` are ESLint-blocked in `libs/integrations/**`, `libs/oms/**`, `libs/core/**/domain/ports/**`, and `apps/{api,worker}/**`.
4. **Same-context relative imports stay relative.** Inside `libs/core/src/<ctx>/**`, importing `../../<ctx>.tokens` (depth ≤ `../..`) is permitted; the deep-path ESLint rule above matches against the `@openlinker/core/*` prefix and doesn't fire on relative paths.
5. **Token-naming convention**: `{CONTEXT}_{INTERFACE}_TOKEN` — e.g. `INVENTORY_REPOSITORY_TOKEN`, `OFFER_LINKING_SERVICE_TOKEN`, `IDENTIFIER_MAPPING_PORT_TOKEN`. Symbol description matches the underlying interface name (`Symbol('InventoryRepositoryPort')`).
6. **`<ctx>.tokens.ts` files must contain only `export const <NAME>_TOKEN = Symbol(...);` declarations.** Non-Symbol exports (types, helpers, constants) belong in `<ctx>.types.ts` or another dedicated file — `export *` from the tokens file in the sub-barrel would otherwise widen the public surface unintentionally.

**Exception — a vocabulary-only concern has no tokens file, until it needs one.** Rule 1 exists so a context's DI bindings are discoverable from one place. A concern that publishes only value types and pure guards — no service, no repository, no port, and therefore no NestJS module either — has no bindings to discover, so an empty `<ctx>.tokens.ts` would be ceremony and `export *` from it would widen the barrel with nothing.

`sales-documents` was this concern from #2100 (ADR-041 decision 1's "module now, context later" first slice) until #2170 gave its rule engine a real module + repositories; the exception ended there, exactly as designed — it now owns an ordinary `sales-documents.tokens.ts` with the usual sub-barrel `export *` line. That is the worked example, and the point of the paragraph: **the exemption expires the day the concern needs a binding.**

Two concerns hold it today — `fulfillment-authority` (#2304, [ADR-052](./architecture/adrs/052-independently-assignable-fulfillment-authorities.md) / [ADR-053](./architecture/adrs/053-fulfillment-authority-vocabulary-leaf.md)) and `order-lifecycle` (#2305, [ADR-059](./architecture/adrs/059-order-lifecycle-derived-phase.md)) — and ADR-053 is explicit that this is a **starting posture, not a permanent vow**: each grows an ordinary `<ctx>.tokens.ts` when its first binding arrives, exactly as `sales-documents` did. What must NOT lapse in the meantime is the separate, load-bearing property these three share — **zero sibling-core-context edges** (see `docs/architecture-overview.md § Cross-context dependencies in core`), which is what keeps a consumer's value-import CJS-cycle-safe and which `libs/core/src/__tests__/barrel-purity.spec.ts` enforces per leaf. Framework-freedom and sibling-edge-freedom are different properties; only the second is enforced, and #2170 is the proof they are separable.

**`fulfillment` (#2391) is a leaf that does NOT hold the exemption, and that is the rule applied rather than an exception to it.** The exemption's precondition is that a concern is *vocabulary-only* — "no service, no repository, no port, and therefore no NestJS module either" — and its expiry is "the day the concern needs a binding". For `fulfillment` that day is already named: #2392 lands `FULFILLMENT_WORK_REPOSITORY_TOKEN` with the `fulfillment_works` schema, and ADR-053 additionally places the A2/A3 authority-resolution services in this context. The two leaves above hold the exemption because on their ship day nobody could name their first binding; applying it here in order to delete it one PR later would be the ceremony, not the file. The file therefore ships with a header stating why it is empty, plus the ordinary sub-barrel `export *` line so the next slice cannot forget it — and an `export {};` so the module compiles, since a `.ts` file with no export statement is not a module and the star re-export would fail `TS2306`.

✅ **Good:**
```typescript
// libs/core/src/inventory/inventory.tokens.ts — token-only
export const INVENTORY_REPOSITORY_TOKEN = Symbol('InventoryRepositoryPort');
export const INVENTORY_SYNC_SERVICE_TOKEN = Symbol('IInventorySyncService');

// libs/core/src/inventory/index.ts — sub-barrel
export * from './inventory.tokens';

// External consumer
import { INVENTORY_REPOSITORY_TOKEN } from '@openlinker/core/inventory';
```

❌ **Bad:**
```typescript
// Cherry-pick in the sub-barrel — fragile (new tokens silently drop off)
export { INVENTORY_REPOSITORY_TOKEN } from './inventory.tokens';

// Deep import from outside the context — ESLint error, fails at runtime under #591
import { INVENTORY_REPOSITORY_TOKEN } from '@openlinker/core/inventory/inventory.tokens';

// Non-Symbol export sneaks through the star — widens public surface
// (inside <ctx>.tokens.ts)
export type TokenKey = '…';   // ❌ move to <ctx>.types.ts
```

---

### ORM ↔ Domain Mapping

**Mapping between ORM entities and domain entities must live in the infrastructure persistence layer.** Application services work only with domain entities, never ORM entities.

**Rules:**
1. **Mapping is private in repository** (default approach)
2. **Extract to mapper module** only if mapping is reused in multiple places
3. **Application services never touch ORM entities**

**Date columns are `timestamptz`.** Declare every date column with `type: 'timestamptz'`, including `@CreateDateColumn` and `@UpdateDateColumn`. See [Database Migrations § Best Practices](./migrations.md#best-practices); `scripts/check-date-columns.mjs` enforces it.

**Option A (Default): Keep mapping private in repository**

```typescript
// infrastructure/persistence/repositories/product.repository.ts
@Injectable()
export class ProductRepository implements ProductRepositoryPort {
  async findById(id: string): Promise<Product | null> {
    const entity = await this.ormRepository.findOne({ where: { id } });
    return entity ? this.toDomain(entity) : null;
  }
  
  // Private mapping methods
  private toDomain(entity: ProductOrmEntity): Product {
    return new Product(
      entity.id,
      entity.name,
      entity.sku,
      // ... map all fields
    );
  }
  
  private toOrm(product: Product): ProductOrmEntity {
    const entity = new ProductOrmEntity();
    entity.id = product.id;
    entity.name = product.name;
    // ... map all fields
    return entity;
  }
}
```

**Option B (Only if reused): Extract to mapper module**

```typescript
// infrastructure/persistence/mappers/product.mapper.ts
export const ProductMapper = {
  toDomain(entity: ProductOrmEntity): Product {
    return new Product(
      entity.id,
      entity.name,
      entity.sku,
    );
  },
  
  toOrm(product: Product): ProductOrmEntity {
    const entity = new ProductOrmEntity();
    entity.id = product.id;
    entity.name = product.name;
    return entity;
  },
};
```

✅ **Good:**
```typescript
// Repository handles mapping internally
async findById(id: string): Promise<Product | null> {
  const entity = await this.ormRepository.findOne({ where: { id } });
  return entity ? this.toDomain(entity) : null; // Returns domain entity
}
```

❌ **Bad:**
```typescript
// Service works with ORM entities
const ormEntity = await this.repository.findOrmEntity(id); // ❌
const product = this.mapToDomain(ormEntity); // ❌ Mapping in service
```

### Domain Layer Independence

**Domain layer must NOT depend on NestJS or any framework code.**

✅ **Good**:
```typescript
// domain/entities/product.entity.ts
export class Product {
  constructor(
    public readonly id: string,
    public readonly name: string,
    public readonly sku: string,
  ) {}
}
```

❌ **Bad**:
```typescript
// domain/entities/product.entity.ts
import { Entity, Column } from 'typeorm'; // ❌ Framework dependency in domain

@Entity()
export class Product {
  @Column()
  id: string;
}
```

### Behavior on Domain Entities

**Entities are anemic-by-default, with a bounded allowance for *pure read-only* behavior.** See [ADR-011](./architecture/adrs/011-domain-entity-behavior.md) for the decision and rationale (immutable entities + thin data-mapper persistence + an orchestration-shaped domain).

A domain entity **MAY** expose:

- instance getters/methods that are **pure synchronous functions of its own already-loaded fields** — no `async`/`Promise`, no parameters except scalars or a `Date now`, no I/O, no repository/port/service access, no reach into sibling aggregates, no imports beyond the entity's own `*.types.ts` (e.g. the existing `RefreshToken.isActive(now)`, `PasswordResetToken.isUsable(now)`);
- **pure static factories** that only call the constructor (e.g. the existing `AllegroQuantityCommand.create`).

A domain entity **MUST NOT** carry state-mutation methods, `async` behavior, cross-aggregate logic, or event emission. State changes go through explicit repository methods (`updateStatus`, `incrementCounters`, `upsert`); orchestration stays in application services. Return-new-instance transformations are out of scope for now (deferred — see [ADR-011](./architecture/adrs/011-domain-entity-behavior.md)). Behavior that exceeds a single-entity field derivation but spans entities belongs in a domain service — the `domain-services/` convention exists but is not yet instantiated — not on the entity.

✅ **Good** (a real, shipping example):
```typescript
// libs/core/src/users/domain/entities/refresh-token.entity.ts
export class RefreshToken {
  constructor(
    public readonly expiresAt: Date,
    public readonly revokedAt: Date | null,
    // ... other readonly fields
  ) {}

  // Pure function of the entity's own fields — no I/O, no mutation.
  isActive(now: Date = new Date()): boolean {
    return this.revokedAt === null && this.expiresAt.getTime() > now.getTime();
  }
}
```

❌ **Bad**:
```typescript
export class SomeBatch {
  // ❌ state mutation — entities are readonly; persistence is a thin data-mapper
  markChildSucceeded(): void { /* ... */ }
  // ❌ async / I/O — belongs in an application service
  async loadChildren(): Promise<OfferCreationRecord[]> { /* ... */ }
}
```

### Error Handling

**Use custom exceptions** for domain errors, standard exceptions for infrastructure errors.

**Domain exceptions** should be defined in `domain/exceptions/` directory:

```typescript
// domain/exceptions/product-not-found.exception.ts
export class ProductNotFoundException extends Error {
  constructor(productId: string) {
    super(`Product not found: ${productId}`);
    this.name = 'ProductNotFoundException';
    Error.captureStackTrace(this, this.constructor);
  }
}

// Usage
if (!product) {
  throw new ProductNotFoundException(productId);
}
```

**Repository error handling pattern:**

Repositories must **convert infrastructure errors to domain errors**. Never expose infrastructure-specific error types (TypeORM, database) through ports.

✅ **Good:**
```typescript
// Repository catches infrastructure error and throws domain error
@Injectable()
export class ProductRepository implements ProductRepositoryPort {
  async insertMapping(mapping: IdentifierMapping): Promise<IdentifierMapping> {
    try {
      const saved = await this.ormRepository.save(this.toOrm(mapping));
      return this.toDomain(saved);
    } catch (error) {
      // Convert infrastructure error to domain error
      if (error instanceof QueryFailedError && error.message.includes('duplicate key')) {
        throw new DuplicateIdentifierMappingError(
          mapping.entityType,
          mapping.externalId,
          mapping.platformType,
          mapping.connectionId,
        );
      }
      throw error;
    }
  }
}
```

❌ **Bad:**
```typescript
// Repository port exposes infrastructure-specific error checking
export interface ProductRepositoryPort {
  isUniqueViolationError(error: unknown): boolean; // ❌ Infrastructure-specific
}

// Repository throws infrastructure error
catch (error) {
  if (error instanceof QueryFailedError) {
    throw error; // ❌ Infrastructure error leaks to application
  }
}
```

**Handle errors at the application layer**:

```typescript
@Injectable()
export class ProductService {
  async getProduct(productId: string): Promise<Product> {
    try {
      return await this.repository.findById(productId);
    } catch (error) {
      if (error instanceof ProductNotFoundException) {
        throw error; // Re-throw domain exceptions
      }
      this.logger.error('Failed to get product', error);
      throw new InternalServerErrorException('Failed to retrieve product');
    }
  }
}
```

**Error handling in concurrent operations:**

For concurrency-safe operations (e.g., get-or-create), catch domain errors and retry:

```typescript
@Injectable()
export class IdentifierMappingService {
  async getOrCreateInternalId(...): Promise<string> {
    try {
      await this.repository.insertMapping(mapping);
      return internalId;
    } catch (error) {
      // Handle domain error (not infrastructure error)
      if (error instanceof DuplicateIdentifierMappingError) {
        // Retry: select and return winner
        const winner = await this.repository.findByExternalKey(...);
        return winner.internalId;
      }
      throw error;
    }
  }
}
```

**Error codes on HTTP responses (#3860):**

Every error the API sends carries a stable `code` next to its English `message` (`ApiErrorEnvelope` in `@openlinker/shared/errors`). The frontend picks its copy by `code` (ADR-081); `message` is for developers and logs.

- The catch-all `ApiErrorCodeFilter` fills `code` for any error that has none: a legacy upper-snake-case `error` value, else `HTTP_<status>`. A domain filter wraps its body in `withApiErrorCode(body, status)`.
- When an operator should be told WHY a request was refused, throw `CodedHttpException(status, code, message, params?)` (`apps/api/src/common/errors`) and add the code to `ApiErrorCodeValues`. A code is a contract: never rename it or change its meaning. `params` are values for the copy, never sentences.
- A request body that fails DTO validation answers `code: 'VALIDATION_FAILED'` with one `fields` entry per failed constraint: dotted `path` (`items.0.quantity`), `code` = the class-validator constraint key, `params` = its primitive arguments (`{ min: 1 }`). Register the pipe through `createValidationPipe()` (`apps/api/src/common/validation`), the one producer `main.ts` and the integration harness share; a plugin's config shape errors carry the same `fields`.
- `ApiErrorCodeFilter` must stay first in `buildGlobalExceptionFilters`: Nest checks global filters in reverse order and its empty `@Catch()` matches everything.

### Nullability

**Use strict null checks** and handle null/undefined explicitly.

✅ **Good**:
```typescript
async getProduct(productId: string): Promise<Product | null> {
  const product = await this.repository.findById(productId);
  if (!product) {
    return null;
  }
  return product;
}
```

❌ **Bad**:
```typescript
async getProduct(productId: string): Promise<Product> {
  return await this.repository.findById(productId); // May return null
}
```

### Logging

**Use the `Logger` factory** from `@openlinker/shared/logging`. It implements the framework-neutral `LoggerPort` contract; the active backend is swapped at host boot (Nest in apps, console default everywhere else).

```typescript
import { Logger } from '@openlinker/shared/logging';

@Injectable()
export class ProductService {
  private readonly logger = new Logger(ProductService.name);

  async syncProduct(productId: string) {
    this.logger.log(`Syncing product: ${productId}`);
    try {
      // ...
      this.logger.log(`Product synced successfully: ${productId}`);
    } catch (error) {
      this.logger.error(`Failed to sync product: ${productId}`, (error as Error).stack);
      throw error;
    }
  }
}
```

**Host wiring** (apps/api, apps/worker only):

```typescript
import { installNestLogger } from '@openlinker/shared/logging/nest';

async function bootstrap() {
  installNestLogger(); // first statement — routes every Logger call through @nestjs/common
  // ...
}
```

Library code and plugins must NOT import from `@openlinker/shared/logging/nest`. The neutral `@openlinker/shared/logging` ships its own console-based default, so `new Logger(ctx)` works zero-config.

**Log levels** (from `LogLevelValues` / `LogLevel`):
- `log()`: General information
- `debug()`: Detailed debugging information
- `warn()`: Warnings
- `error(message, stack?, context?)`: Errors with optional stack traces

### Async/Await

**Always use async/await** instead of Promises with `.then()`.

✅ **Good**:
```typescript
async syncProduct(productId: string): Promise<void> {
  const product = await this.repository.findById(productId);
  const inventory = await this.inventoryMaster.getInventory(productId);
  await this.syncToMarketplaces(product, inventory);
}
```

❌ **Bad**:
```typescript
syncProduct(productId: string): Promise<void> {
  return this.repository.findById(productId)
    .then(product => {
      return this.inventoryMaster.getInventory(productId)
        .then(inventory => {
          return this.syncToMarketplaces(product, inventory);
        });
    });
}
```

### Validation

**Validate input at the interface layer** using DTOs with `class-validator`:

```typescript
// interfaces/http/dto/create-product.dto.ts
import { IsString, IsNotEmpty, IsOptional, IsNumber } from 'class-validator';

export class CreateProductDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsNotEmpty()
  sku: string;

  @IsNumber()
  @IsOptional()
  price?: number;
}

// interfaces/http/product.controller.ts
@Post()
async createProduct(@Body() dto: CreateProductDto): Promise<ProductResponse> {
  return this.productService.createProduct(dto);
}
```

### User-facing copy (frontend)

*See [ADR-081](./architecture/adrs/081-frontend-owned-ui-translation.md) and [frontend-architecture.md § Internationalization](./frontend-architecture.md#internationalization-i18n).*

Every word an operator reads in `apps/web` comes from a translation file, in English and Polish.

- **File**: core copy goes in `apps/web/src/locales/en/<namespace>.json` and `pl/<namespace>.json`, one file per namespace named after the feature folder (`orders`, `returns`; `ui` for the shared primitives, `format` for the formatters). A plugin keeps its namespace in `plugins/<id>/locales/<lang>.json` and registers it with `definePluginMessages`. Existing English-only `*.copy.ts` / `-copy.ts` modules move into their feature's namespace in the extraction PRs.
- **Shape**: nest keys by component, then by element: `orders.header.title`, `orders.filters.status.label`. Keys are sorted at every level (`pnpm i18n:sort`); a namespace reads only itself and `ui.common`.
- **Keys**: `camelCase`, named for meaning, not for the English text (`emptyState.title`, not `noOrdersFound`). One key for a repeated sentence; one sentence per key, never fragments joined at runtime.
- **Params**: `{name}` placeholders; the same placeholders in every language.
- **Tight spots**: give a key that sits in a button, nav item, chip or header a character budget in `locales/limits.json` (`"orders:header.createShipment": 18`); `check-locales` fails when either language exceeds it.
- **Plurals**: `{ one, other }` in English, `{ one, few, many, other }` in Polish, rendered with `usePlural`; the count is `{n}`. An object with exactly the keys `one` and `other` is a plural, so never name a section that way.
- **Numbers, money, dates**: `useFormat`. Never `toLocaleString()` without the active locale, `toFixed()` for display, or a hard-coded `'en-US'`.
- **Style**: sentence case, plain hyphen (no em dash), British English, operator vocabulary, Polish terms from [i18n-glossary.md](./i18n-glossary.md).
- **Server text**: never render an API error's `message`. Show `describeApiError(error, '<namespace>')`, which picks the copy by the error's `code` (`locales/<lang>/errors.json`, or the feature's `apiErrors.<CODE>`); branch on `error.code`, never on the message text (#3867). A reason the backend stores or returns gets a code (and params) beside its English sentence, and the frontend phrases the code; the sentence is shown only under the not-translated label (#3866).

✅ **Good**:
```tsx
const copy = useMessages('orders').header;
const plural = usePlural();
return <PageHeader title={copy.title}>{plural(count, copy.needsAttention)}</PageHeader>;
```

❌ **Bad**:
```tsx
<PageHeader title="Orders">{count} order{count === 1 ? '' : 's'} need attention</PageHeader>
```

### Route authorization

**Every HTTP route in `apps/api` declares its audience with exactly one of three decorators, and
`RolesGuard` denies when none is present** (#2079).

| Decorator | Means | Guard behaviour |
|---|---|---|
| `@Public()` | no authentication at all — this route has no OL user principal | `JwtAuthGuard` bypassed; `RolesGuard` short-circuits |
| `@Roles(...)` | restricted to the listed roles | membership test against `req.user.role` |
| `@AnyRole()` | **deliberately** open to every authenticated user | allowed once a principal is present |
| *(none)* | nobody decided | **403** |

Before #2079 the guard returned `true` for any route with no `@Roles()`, so an undecorated route
authorized any authenticated principal — ~27% of the surface, buyer PII among it. `@AnyRole()`
exists so that *"nobody decided"* and *"everybody may"* stop sharing one representation, which is
the absence of a decorator. Four rules follow:

1. **`@AnyRole()` is method-level only.** A class-level one silently covers every route added to
   that class later, re-creating "undecorated inherits open" at class granularity and destroying
   the property deny-by-default buys — that a *new* route fails closed. `@Roles()` at class level
   is fine and in use: a **narrowing** default is safe to inherit, a **widening** one is not.
2. **`@AnyRole()` means "every role that exists today, deliberately."** Adding a role to
   `UserRoleValues` widens every site at once, so `apps/api/src/auth/user-role-values.spec.ts`
   fails the build on a change to that union — review the `@AnyRole()` sites, narrow what the new
   role must not reach, and update the list in the *same* commit.
3. **A non-user principal never appears on `req.user`; it gets `@Public()` and its own verifier.**
   `RolesGuard` only understands OL users, so placing a device, station or agent token on
   `req.user` would put a non-user principal inside the role model — and before #2079 that
   principal reached every undecorated route. MCP is the worked example (see below): `@Public()`
   plus a dedicated `OAuthTokenVerifier` populating `req.auth`, which no guard reads. ADR-071
   applies the same reasoning to the pack bench and concludes it needs no principal of its own.
4. **`apps/api/src/auth/route-authorization-coverage.spec.ts` enforces all of this.** It
   *discovers* controllers rather than listing them, covers every verb, and enforces the
   `*.controller.ts` filename convention it relies on — a hand-listed set is how its predecessor
   came to exclude every PII read.

`CsrfGuard` is **not** an `APP_GUARD`; it is hand-applied to `/auth/refresh` and `/auth/logout`
only. There is no global CSRF coverage to assume.

### MCP-protocol routes

The MCP Streamable-HTTP ingress (`apps/api/src/mcp/transport/`, #1486) does **not** use the global
`JwtAuthGuard`. It is `@Public()` (to opt out of that guard) + `VERSION_NEUTRAL` (a URL pasted into an MCP
client's config must not drift under the `/v1` prefix) + the MCP SDK's `requireBearerAuth` middleware, which
validates against OL's `OAuthTokenVerifier` implementation.

Admin token management (`/mcp/tokens`) is the opposite — ordinary session auth with `@Roles('admin')`. Keep the
two auth models in **separate controllers** so they never blur.

**Never log or serialize an `AuthInfo` wholesale** — it carries the raw bearer token. Log a redacted projection
built from `AuthInfo.extra` via `redactPrincipal` (`{ mcpTokenId, olUserId, olRole, scopes }`).

#### MCP tools (`*.tool.ts`, #1487)

An MCP tool is declared as an `McpToolDefinition` in a `*.tool.ts` file under `apps/api/src/mcp/tools/read/`
(or `.../write/` when #1489 lands), exported by a `create{Name}Tool(deps)` factory that takes its core service
directly. The suffix marks "a unit of agent-facing capability", parallel to `*.controller.ts` for HTTP.

Rules:

- **A tool file contains only its read and its projection.** Rate limiting, audit logging, and error mapping are
  applied once by `McpToolRegistryService`'s per-call wrapper. A tool that imports the limiter or the audit
  logger is a bug — those concerns must not be re-implementable per tool, or one will eventually be forgotten
  (most likely releasing an in-flight slot on the throw path).
- **Always project; never return a domain entity or a snapshot wholesale.** A tool result is handed to an
  external LLM provider acting as a de-facto sub-processor. Projections are explicit allowlists so that fields
  added to the underlying shape later cannot silently start leaking — this is why `get_order` enumerates line-item
  fields rather than spreading them, and why `list_connections` never returns a `Connection`.
- **Only accept an argument the underlying read actually honours.** Where a read has no connection axis (e.g.
  inventory), omit `connectionId` from the schema rather than accepting and ignoring it — a calling agent infers
  meaning from the schema and would wrongly believe it had scoped the result.
- **Descriptions are agent-facing copy, not documentation.** The model reads the description to decide whether to
  call the tool and how to interpret an empty result. Because tool *registration* is capability-gated while the
  data comes from OL's own store, an empty result can mean "no data yet" — say so explicitly.

##### Scope and role (`requiredScope` / `requiresAdmin`, #1488)

Every `McpToolDefinition` declares both, and both are **required fields, never optional-with-default**. A write
tool that forgot to declare `requiresAdmin` would default to *unprivileged* — the wrong failure direction for a
security field, so the compiler asks instead.

- **Never enforce scope inside a tool file.** `McpToolRegistryService` applies the check, in two places: at
  registration (so an unusable tool is not listed) and at call time, before `rateLimiter.acquire`, so a refused
  call spends no budget. Registration filtering is a *listing* concern, not the security boundary.
- **Refusal copy names what is missing** (`describeAuthzRefusal`), because the model reads it to decide whether
  to ask its operator for a differently-scoped token or to give up.
- **A write tool must not inherit an optional field that its persistence layer matches on.** The canonical case
  is `upsert_category_mapping`: `CategoryMappingInput.sourceConnectionId` is optional in core (a #1036
  record-only gap), but the repository upsert matches it with `IsNull()` semantics — so an agent omitting it
  inserts a duplicate row while resolution (oldest-wins) keeps using the operator's original. The tool's own Zod
  schema makes it required. **Check what the write actually keys on before mirroring a core type verbatim.**
- **If a read tool's underlying chain contains a latent write, pin it with a test.** `resolve_category` declares
  `mcp:read` and is correct only because `CategoryResolutionService.tryProvision()` is still a stub; a spec
  asserts it never resolves via `provision`, so wiring that step (#1041) fails the build rather than silently
  granting read tokens a destination write.

### Type Safety

**Avoid `any` type**. Use `unknown` if type is truly unknown, then narrow it:

```typescript
function processData(data: unknown): void {
  if (typeof data === 'string') {
    // TypeScript knows data is string here
    console.log(data.toUpperCase());
  }
}
```

### Import Aliases

**Always import core symbols through the top-level barrel; use short relative paths for same-context cross-layer files.**

**Available aliases** (configured in `tsconfig.base.json`):
- `@openlinker/core/*` - Core library modules (top-level barrels only — see below)
- `@openlinker/shared/*` - Shared utilities
- `@openlinker/api/*` - API application modules
- `@openlinker/oms` - The first-party OMS product package (#2390, ADR-055). Barrel-only: its `exports` map publishes the root entry point and nothing else, exactly as `libs/core` does.

**The runtime constraint** (#591, #594): `libs/core/package.json` `exports` exposes only the top-level context barrels (`@openlinker/core/<ctx>`) plus the explicitly exported sub-barrels — `@openlinker/core/listings/services` (Nest wiring, #337/#359) and `@openlinker/core/<ctx>/orm-entities` (host-only ORM-entity access, #594). Deep paths like `@openlinker/core/<ctx>/domain/...`, `.../application/...`, `.../infrastructure/...` are **not exported** — they fail at Node runtime with `ERR_PACKAGE_PATH_NOT_EXPORTED`. ESLint guards this in `libs/integrations/**`, `libs/oms/**` (#2390) and `apps/{api,worker}/**`; the `orm-entities` sub-barrels carry an additional ban in `libs/integrations/**`, `libs/oms/**` and core port files so plugins never see TypeORM types.

**Rules**:

1. **Same-context cross-layer files** (importer and target both inside `libs/core/src/<ctx>/`): use a relative import IF the path fits ≤ `../..`. Most application/services or infrastructure/adapters reaching back to domain/ fall here (`../../domain/...`). The general ESLint override at `.eslintrc.js:192-202` permits this for `infrastructure/`, `persistence/`, and `application/` folders.

2. **Same-context but deeper than `../..`** (importer is in `<ctx>/<layer>/<deeper>/<dirs>/`): use the **top-level barrel alias** `@openlinker/core/<ctx>` instead. The deep-relative-imports ban (rule 5 below) wins over the cross-layer-relative rule.

3. **Cross-context imports** (different contexts inside `libs/core`, or across packages): use the top-level barrel alias `@openlinker/core/<ctx>`. Never reach into `/domain/`, `/application/`, or `/infrastructure/` sub-paths.

4. **Local/neighbor files** (same folder or one up): relative imports (`./`, `../`).

5. **External packages**: package names directly (`@nestjs/common`, `typeorm`).

6. **Ban deep relative imports**: Avoid `../../../` or deeper. If you'd need that, the import is cross-context — route it through the barrel.

✅ **Good**:
```typescript
// Local / neighbor — relative
import { IIdentifierMappingService } from './identifier-mapping.service.interface';
import { IdentifierMappingDto } from '../dto/identifier-mapping.dto';

// Same-context cross-layer (e.g., application/services → domain/ports), fits ≤ ../..
import { IdentifierMappingPort } from '../../domain/ports/identifier-mapping.port';

// Cross-context — barrel only
import { Connection } from '@openlinker/core/identifier-mapping';
import { Product, ProductMasterPort } from '@openlinker/core/products';
import { Logger } from '@openlinker/shared/logging';

// External packages
import { Injectable } from '@nestjs/common';
import { Repository } from 'typeorm';
```

❌ **Bad**:
```typescript
// Don't reach into core internals — fails at Node runtime, banned by ESLint
import { Connection } from '@openlinker/core/identifier-mapping/domain/entities/connection.entity';
import { IdentifierMappingPort } from '@openlinker/core/identifier-mapping/domain/ports/identifier-mapping.port';

// Don't use deep relative imports — same target is reachable via the barrel
import { IdentifierMappingPort } from '../../../domain/ports/identifier-mapping.port';

// Don't use relative imports for cross-package
import { Logger } from '../../../shared/logging';
```

**Why this approach**:
- **Top-level-barrel-only for cross-context**: deep paths leak internals; when a context refactors its layout (or a domain entity moves to a new bounded context), plugins/consumers don't break.
- **Short relative for same-context cross-layer**: avoids the `ERR_PACKAGE_PATH_NOT_EXPORTED` runtime trap and keeps intra-context refactors local.
- **Enforceable**: ESLint guards at `.eslintrc.js` (port files, integration packages, host apps) reject deep aliases at lint time; package.json `exports` reject them at Node runtime.

**Sub-barrels** are the narrow exception to "top-level-barrel-only". They exist to expose a host-only seam that would otherwise pollute the contract surface plugins consume. Four families exist today:

- `@openlinker/core/listings/services` — the `ListingsModule` + the 8 `@Injectable` service classes. Kept off the main `@openlinker/core/listings` barrel to prevent runtime circular requires when sibling packages value-import the contract from the main barrel (#337/#359).
- `@openlinker/core/<ctx>/orm-entities` — TypeORM-decorated ORM entities for each context that has cross-context consumers (today: `products`, `inventory`, `orders`, `sync`, `identifier-mapping`, `integrations`, `content`). Kept off the main barrel because TypeORM entities are infrastructure detail; exposing them would couple plugins to TypeORM (#594). Consumed only by integration-test fixtures/helpers in `apps/{api,worker}/test/` and by core orchestration modules that need to register a sibling context's entity (today: `listings.module.ts`). The TypeORM CLI itself discovers entities via a filesystem glob in `apps/api/src/database/data-source.ts`, not through these sub-barrels.
- `@openlinker/<package>/<ctx>/testing` — in-memory fake adapters for plugin-author `*.spec.ts` consumption (#601). Today: `@openlinker/core/identifier-mapping/testing`, `@openlinker/core/integrations/testing`, `@openlinker/core/events/testing`, `@openlinker/shared/cache/testing`. Each fake implements the corresponding `*.port.ts` interface and lives at `<ctx>/testing/in-memory-{capability}.adapter.ts`. Kept off the main barrel because (1) plugin authors consume them only from test files, never from runtime code, and (2) keeping them on a dedicated subpath prevents accidental imports from production paths that would pull test-only logic into the runtime bundle.

- `@openlinker/core/<ctx>/types` — the **cycle-breaker** family: a context's dependency-free vocabulary, published WITHOUT its NestJS module, its services or its ORM entities. Today: `orders/types` (#2155), `invoicing/types` and `fiscalization/types` (#2515). It exists for a consumer that may not depend on the context at all - `sales-documents` is a zero-outbound-core-context-edge leaf, yet ADR-065 requires its per-order projection to NAME the existing invoice and fiscal status vocabularies rather than declare a third one. An `import type` from such a sub-barrel erases at build time, so it emits no `require()` and cannot close the CJS cycle `libs/core/src/__tests__/barrel-purity.spec.ts` guards; that spec lists the authorized specifiers, and `scripts/check-types-sub-barrels.mjs` bounds the other side, asserting a `<ctx>/types.ts` re-exports only from `./domain/types/**` so a repository port or ORM entity can never reach a consumer through it.

Add a new `<ctx>/orm-entities` sub-barrel only when an external consumer needs a context's ORM entity — same-module registrations should keep using relative paths into `infrastructure/persistence/entities/`. Plugin packages (`libs/integrations/**`) and core port files are ESLint-blocked from importing any `orm-entities` sub-barrel.

Add a new `<ctx>/types` sub-barrel only when a consumer genuinely cannot import the main barrel - a leaf context forbidden from depending on the source context, or a value-import cycle. Re-export from `./domain/types/**` and nothing else, and prefer type-only exports: a value export is what turns an erased edge back into a real one.

Add a new `<ctx>/testing` sub-barrel when a port's mocking surface is large or stateful enough that hand-rolling it in every spec is high-friction (the four ports listed above qualify; trivial ports with one or two methods do not). The fake class implements the port interface verbatim and exposes a small set of `clear()` / `seed(...)` test helpers; plugin authors consume them via the package-exports subpath.

**Import Order**:
1. External packages (NestJS, TypeORM, etc.)
2. Cross-boundary imports (using aliases)
3. Local imports (relative paths)

```typescript
// 1. External packages
import { Injectable } from '@nestjs/common';
import { Repository } from 'typeorm';

// 2. Cross-boundary imports (top-level barrels only — #591)
import { Logger } from '@openlinker/shared/logging';
import { IdentifierMappingPort } from '@openlinker/core/identifier-mapping';

// 3. Local imports (relative)
import { IIdentifierMappingService } from './identifier-mapping.service.interface';
import { IdentifierMappingDto } from '../dto/identifier-mapping.dto';
```

**ESLint Recommendation**:
- Allow relative imports up to `../..`
- Require aliases for `../../../` or deeper
- Require aliases for cross-package imports

#### Workspace dependency declarations

The rules above govern how you *write* an import. This one governs what the **manifest** must then declare: a package must declare every `@openlinker/*` workspace package it imports in production source, in whichever bucket is semantically right — `dependencies` for a runtime import, `devDependencies` for build/tooling-only, `peerDependencies` only for a package the host supplies.

Declaring it is what gives `pnpm -r` the topological edge it uses to order builds. **A tsconfig `references` entry does not**, because pnpm never reads tsconfig. A package that references a sibling project without declaring the manifest edge therefore lands in the *same* `pnpm -r` chunk as that sibling, and both `tsc -b` processes emit into the sibling's `dist/` concurrently — a nondeterministic `TS2306 … is not a module` failure (#2011). Omitting the declaration also leaves the emitted `dist`'s bare specifiers resolving only through `shamefully-hoist`, i.e. through *other* packages' declarations.

All four dependency buckets create a pnpm ordering edge, so the bucket choice is a semantics question, not a mechanics one.

**Enforcement.** `scripts/check-workspace-dep-declarations.mjs` (run from `pnpm lint` via `pnpm check:invariants`) asserts both directions — every tsconfig `references` entry and every production `@openlinker/*` import must resolve to a declared dependency. It fails the build with a `file` + reason on any regression. Test files are out of scope (test-import policy is deliberately looser), as is `apps/e2e` (Playwright support code with no build step or runtime).

#### Host-app `paths` aliases

`apps/api` and `apps/worker` start in development from source, through the `compilerOptions.paths` aliases in their own `tsconfig.json`. A workspace package with no alias resolves to its `dist/`, which does not exist on a clean clone until `pnpm build` runs, so `pnpm start:dev:api` or `pnpm start:dev:worker` fails with `TS2307`. When an app starts to import a new `@openlinker/*` package, add both aliases to that app's `tsconfig.json`:

```json
"@openlinker/integrations-<name>": ["../../libs/integrations/<name>/src/index.ts"],
"@openlinker/integrations-<name>/*": ["../../libs/integrations/<name>/src/*"],
```

**Enforcement.** `scripts/check-app-tsconfig-paths.mjs` (run from `pnpm lint` via `pnpm check:invariants`) fails when a non-test file in an app's `src/` imports an `@openlinker/*` specifier that no alias matches, when an integration alias has no `/*` sibling, or when an alias points at a missing file (or, for a `/*` alias, a missing directory). It prints the lines to add. The Jest integration harness resolves through `moduleNameMapper` instead; `scripts/check-jest-integration-mappers.mjs` guards that list.

---

## Testing Standards

### Test Structure

**Unit Tests**: Test individual classes/methods in isolation
**Integration Tests**: Test interactions between components
**E2E Tests**: Test complete workflows

### Unit Test Example

```typescript
// product.service.spec.ts
import { Test, TestingModule } from '@nestjs/testing';
import { ProductService } from './product.service';
import { InventoryMasterPort } from '../domain/ports/inventory-master.port';

describe('ProductService', () => {
  let service: ProductService;
  let inventoryMaster: jest.Mocked<InventoryMasterPort>;

  beforeEach(async () => {
    const mockInventoryMaster: jest.Mocked<InventoryMasterPort> = {
      getInventory: jest.fn(),
      adjustInventory: jest.fn(),
      // ... other methods
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProductService,
        {
          provide: InventoryMasterPort,
          useValue: mockInventoryMaster,
        },
      ],
    }).compile();

    service = module.get<ProductService>(ProductService);
    inventoryMaster = module.get(InventoryMasterPort);
  });

  describe('syncProduct', () => {
    it('should sync product inventory', async () => {
      // Arrange
      const productId = 'product-123';
      const inventory = { productId, quantity: 10, reserved: 2 };
      inventoryMaster.getInventory.mockResolvedValue(inventory);

      // Act
      await service.syncProduct(productId);

      // Assert
      expect(inventoryMaster.getInventory).toHaveBeenCalledWith(productId);
    });
  });
});
```

### Mocking Ports

**Always mock ports, not concrete adapters**:

✅ **Good**:
```typescript
const mockInventoryMaster: jest.Mocked<InventoryMasterPort> = {
  getInventory: jest.fn(),
  adjustInventory: jest.fn(),
};
```

❌ **Bad**:
```typescript
const mockPrestashopAdapter = new PrestashopAdapter(); // Don't use real adapter
```

### Test Coverage

**Minimum coverage requirements**:
- **Core domain logic**: 90%+
- **Application services**: 80%+
- **Infrastructure adapters**: 70%+
- **Controllers**: 70%+

### Test Naming

**Use descriptive test names**:

```typescript
describe('ProductService', () => {
  describe('syncProduct', () => {
    it('should sync product when inventory is available', async () => {
      // ...
    });

    it('should throw error when product not found', async () => {
      // ...
    });

    it('should handle inventory master failure gracefully', async () => {
      // ...
    });
  });
});
```

---

## Git Workflow

### Branch Naming

- **Feature**: `feature/{short-description}` (e.g., `feature/add-shopify-integration`)
- **Bugfix**: `bugfix/{short-description}` (e.g., `bugfix/fix-inventory-sync`)
- **Hotfix**: `hotfix/{short-description}` (e.g., `hotfix/fix-auth-bug`)
- **Chore**: `chore/{short-description}` (e.g., `chore/update-dependencies`)
- **Docs**: `docs/{short-description}` (e.g., `docs/add-api-documentation`)

### Commit Messages

**Use Conventional Commits** format:

```
<type>(<scope>): <subject>

<body>

<footer>
```

**Types**:
- `feat`: New feature
- `fix`: Bug fix
- `docs`: Documentation changes
- `style`: Code style changes (formatting, etc.)
- `refactor`: Code refactoring
- `test`: Adding or updating tests
- `chore`: Maintenance tasks

**Examples**:
```
feat(inventory): add inventory sync service

Implement InventorySyncService that synchronizes inventory from
InventoryMasterPort to marketplace adapters.

Closes #123
```

```
fix(orders): handle null order status gracefully

Add null check in OrderSyncService to prevent crashes when order
status is null.

Fixes #456
```

### Working in a git worktree (#2767)

Every worktree needs its **own** `pnpm install`. The install creates the worktree's `node_modules`
(whose `@openlinker/*` links must point at that worktree's own packages) and its `.husky/_`, which
is generated by the `prepare` script and untracked - a worktree that never ran it has **no
pre-commit hook at all**, so a commit there runs no checks.

Do not link `node_modules` into another worktree to skip the install: eslint and tsc would then
report - and "validate" - the other tree. `scripts/check-worktree-identity.mjs` runs first in the
pre-commit hook and refuses the commit when the working directory is not the git toplevel or when
`node_modules`, a workspace link, or the `node_modules` of any package named in
`pnpm-workspace.yaml` (including `libs/integrations/*`) resolves outside the tree. Its
`--self-check` (the pure rules plus real linked-`node_modules` cases) runs under
`pnpm check:invariants`.

### Pull Requests

**PR Title**: Use conventional commit format
**PR Description**: Include:
- What changed and why
- How to test
- Related issues
- Screenshots (if UI changes)
- A `## Docs` section stating the documentation impact (`path → what changed`, or `None - <reason>` for a doc-neutral change) - a self-attested convention the `/work` and `/ship` skills require so the documentation decision is visible in review

---

## Code Review Guidelines

### Review Checklist

- [ ] Code follows naming conventions
- [ ] Code uses ports/interfaces, not concrete implementations
- [ ] Domain layer has no framework dependencies
- [ ] Error handling is appropriate
- [ ] Tests are included and passing
- [ ] Logging is appropriate
- [ ] Documentation is updated (if needed)
- [ ] No `any` types (unless justified)
- [ ] Async/await used correctly
- [ ] Input validation present

### Review Focus Areas

1. **Architecture Compliance**: Does it follow hexagonal architecture?
2. **Dependency Direction**: Are dependencies pointing in the right direction?
3. **Testability**: Can it be easily tested?
4. **Error Handling**: Are errors handled appropriately?
5. **Performance**: Are there any performance concerns?

---

## Architecture Decision Records (ADRs)

Non-trivial architectural decisions are captured in [`docs/architecture/adrs/`](./architecture/adrs/). ADRs document the *why* of a decision — what we chose, what we rejected, and the trade-offs — complementing [`docs/plans/`](./plans/) (the *what* of implementation) and [`docs/architecture-overview.md`](./architecture-overview.md) (the current state).

Write an ADR when:
- A choice affects multiple bounded contexts or the plugin contract.
- The decision has non-trivial trade-offs and at least one alternative was seriously considered.
- Future maintainers might ask "why didn't we just do X instead?"
- A future change would require coordinated migration across packages.

Don't write one for local refactors, bug fixes, routine feature additions without architectural impact, or routine dependency upgrades.

See [`docs/architecture/adrs/README.md`](./architecture/adrs/README.md) for the full practice — numbering convention, status taxonomy, supersession protocol, and authoring template.

---

## ESLint & Prettier Configuration

### ESLint Config

```json
{
  "extends": [
    "@nestjs/eslint-config-nestjs",
    "plugin:@typescript-eslint/recommended",
    "plugin:@typescript-eslint/recommended-requiring-type-checking",
    "prettier"
  ],
  "rules": {
    "@typescript-eslint/no-explicit-any": "error",
    "@typescript-eslint/explicit-function-return-type": "warn",
    "@typescript-eslint/no-unused-vars": ["error", { "argsIgnorePattern": "^_" }],
    "no-console": ["warn", { "allow": ["warn", "error"] }]
  }
}
```

### Prettier Config

```json
{
  "singleQuote": true,
  "trailingComma": "es5",
  "tabWidth": 2,
  "semi": true,
  "printWidth": 100,
  "arrowParens": "always"
}
```

---
## Testing

OpenLinker uses a comprehensive testing approach with unit tests and integration tests. For detailed information about testing, including Testcontainers, see the [Testing Guide](./testing-guide.md).

### Quick Test Commands

```bash
# Run unit tests (fast, no Docker required)
pnpm test

# Run integration tests (requires Docker, uses Testcontainers)
pnpm test:integration

# Run both test suites
pnpm test && pnpm test:integration
```

### Testcontainers vs Development Stack

**Important**: Integration tests use **Testcontainers** to spin up **ephemeral** PostgreSQL and Redis containers. These are **separate** from the development stack containers managed by `docker-compose.yml`:

| Purpose | Technology | Containers | Lifecycle |
|---------|------------|------------|-----------|
| **Development Stack** | Docker Compose | `postgres`, `redis`, `mysql`, `prestashop` | Persistent (survive restarts) |
| **Integration Tests** | Testcontainers | Ephemeral PostgreSQL + Redis | Auto-created/destroyed per test run |

**Why Separate?**
- ✅ **Isolation**: Tests don't interfere with development data
- ✅ **Clean State**: Each test run starts with a fresh database
- ✅ **No Conflicts**: Tests can run while dev stack is running
- ✅ **CI/CD Ready**: Works identically in local and CI environments

See [Testing Guide](./testing-guide.md) for detailed explanation of Testcontainers and test organization.

## Next Steps

After setting up the development environment:

1. **Configure PrestaShop Webservice API** (see PrestaShop Setup above)
2. **Review Architecture**: Read [Architecture Overview](./architecture-overview.md)
3. **Start Development**: Begin implementing adapters or features
4. **Run Tests**: See [Testing Guide](./testing-guide.md) for comprehensive testing documentation

## Related Documentation
- [Testing Guide](./testing-guide.md) - **Comprehensive testing documentation** (unit tests, integration tests, Testcontainers)
- [Architecture Overview](./architecture-overview.md) - System architecture
- [AI Coding Assistant Guide](./ai-coding-assistant.md) - Behaviour, reasoning expectations and guardrails for AI coding assistants
- [Database Migrations](./migrations.md) - Database migration workflow and best practices

