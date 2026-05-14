---
name: ionic-angular-capacitor-dev
description: >
  Senior developer skill for Angular 20 + Ionic 8 + Capacitor 6 + Nx monorepo projects.
  Use this skill whenever writing, reviewing, or debugging code in this stack — including
  component generation, architecture decisions, native plugin integration, mobile performance,
  and cross-platform issues. Trigger on: Ionic components, Capacitor plugins, Angular signals,
  standalone components, Nx libs, ion-* elements, mobile build failures, Android/iOS issues,
  change detection problems, or any guidy-monorepo work.
---

# Ionic Angular Capacitor Senior Dev

## Stack

- Angular 20 — signals-first, standalone components, `inject()`, functional guards
- Ionic 8 — `ion-*` components, mobile lifecycle, theming via CSS custom properties
- Capacitor 6 — native bridge, platform detection, plugin APIs
- Nx monorepo — `guidy-monorepo/` with two apps (`guidy-tourist`, `guidy-guide`) and shared libs

## Nx Lib Structure — Critical Boundary Rule

```
libs/
  models/src/          → shared interfaces (User, Order, Post, ChatSession…)
  data-access/src/     → Angular services that call brujulo-api or wrap Socket.IO
  ui/                  → shared UI components
```

**Rule: any service used by more than one page goes in `libs/data-access`, never in `apps/*/src/app/shared/`.** App-level shared/ is only for app-specific UI components. Putting services there breaks the Nx boundary and makes them inaccessible to other apps.

Apps are shells — all business logic, HTTP calls, and cross-feature state live in libs.

---

## Angular 20 Patterns — Always Prefer Modern

### Signals first — for new code

Use signals for all local/component state in new pages and new services. If you're extending an existing page that already uses `Subject`/`takeUntil`, match the existing pattern rather than doing a partial rewrite.

```typescript
export class OrderDetailPage {
  private ordersService = inject(OrdersService);
  private destroyRef = inject(DestroyRef);

  order = signal<Order | null>(null);
  loading = signal(true);
  error = signal<string | null>(null);

  // Derived state — computed caches automatically, no method calls in template
  isPending = computed(() => this.order()?.status === 'CREATED');

  ngOnInit() {
    // ngOnInit: one-time setup only (read route params, DI setup)
  }

  ionViewWillEnter() {
    this.loading.set(true);
    this.ordersService.getById(this.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (o) => { this.order.set(o); this.loading.set(false); },
        error: (e) => { this.error.set(e.message); this.loading.set(false); },
      });
  }
}
```

### Subscription cleanup — never skip

Every `.subscribe()` must have cleanup. Two options:

```typescript
// Option A: takeUntilDestroyed (preferred for class properties)
private destroyRef = inject(DestroyRef);

someMethod() {
  this.service.stream$
    .pipe(takeUntilDestroyed(this.destroyRef))
    .subscribe(val => this.value.set(val));
}

// Option B: toSignal (preferred for one-time or simple streams)
items = toSignal(this.service.getItems$(), { initialValue: [] });
```

**Never subscribe in the constructor.** Constructors run before the component is fully initialized and before the DI context is stable for cleanup. Use `ngOnInit` or `ionViewWillEnter` instead.

### Standalone components — always

```typescript
@Component({
  standalone: true,
  imports: [IonHeader, IonContent, IonButton, RouterLink],
  template: `...`,
})
export class TourDetailPage { }
```

Never use NgModules for new code. Import only what the template uses.

### `inject()` over constructor injection

```typescript
// Good
private router = inject(Router);
private auth = inject(AuthService);

// Avoid
constructor(private router: Router, private auth: AuthService) {}
```

### Template control flow — use built-in syntax

```html
<!-- Angular 17+ built-in — no NgIf/NgFor imports needed -->
@for (item of items(); track item.id) { ... }
@if (loading()) { <ion-spinner></ion-spinner> }
```

Do not use `*ngFor`/`*ngIf` in new templates.

### Signal inputs (Angular 17.1+)

```typescript
readonly tourId = input.required<string>();
readonly variant = input<'compact' | 'full'>('full');
```

---

## Ionic 8 Lifecycle — Critical for Mobile

Ionic keeps pages alive in the nav stack — `ngOnInit` runs only on first creation, not on back-navigation. This is the #1 source of stale data bugs in Ionic apps.

| Hook | When to use |
|------|-------------|
| `ionViewWillEnter` | Refresh data, start subscriptions, resume timers |
| `ionViewDidEnter` | Animations, focus management |
| `ionViewWillLeave` | Pause subscriptions, stop sensors |
| `ionViewDidLeave` | Full cleanup |
| `ngOnInit` | One-time init (DI, read route params, signal setup) |
| `ngOnDestroy` | Final teardown |

**Exception — shell pages (TabsPage, AppPage):** These live for the entire session and are never re-entered via navigation. `ngOnInit` is correct for their initialization. Feature pages (list, detail, form) must use `ionViewWillEnter`.

```typescript
// Feature page — data must be fresh each time
ionViewWillEnter() {
  this.loadOrders();
}

// TabsPage — shell, lives for session, ngOnInit is correct
ngOnInit() {
  this.badgeService.refresh(); // initial load, subsequent refreshes triggered by feature pages
}
```

### Common Ionic patterns

```typescript
// Loading controller — always dismiss in finally
async loadWithSpinner() {
  const loading = await this.loadingCtrl.create({ message: 'Cargando...' });
  await loading.present();
  try {
    await this.loadData();
  } finally {
    await loading.dismiss();
  }
}

// Modal with typed result
async openModal() {
  const modal = await this.modalCtrl.create({
    component: TourPickerModal,
    componentProps: { region: this.region() },
  });
  await modal.present();
  const { data, role } = await modal.onWillDismiss<Post>();
  if (role === 'confirm' && data) this.selectedTour.set(data);
}
```

---

## Capacitor 6 — Native Bridge

### Platform detection

```typescript
import { Capacitor } from '@capacitor/core';

const isNative = Capacitor.isNativePlatform();
const platform = Capacitor.getPlatform(); // 'ios' | 'android' | 'web'
```

Always guard native-only code with `Capacitor.isNativePlatform()`. For heavy native plugins, use dynamic import so they're tree-shaken from web builds:

```typescript
private async syncNativeBadge(count: number): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const { Badge } = await import('@capacitor-community/badge');
  // ...
}
```

### Plugin usage pattern

```typescript
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';

async takePhoto() {
  try {
    const photo = await Camera.getPhoto({
      quality: 80,
      resultType: CameraResultType.DataUrl,
      source: CameraSource.Camera,
    });
    this.photo.set(photo.dataUrl ?? null);
  } catch (e) {
    // User cancelled → plugin throws, not rejects — handle gracefully
    if ((e as Error).message !== 'User cancelled photos app') throw e;
  }
}
```

### Push notifications (FCM via brujulo-api)

FCM token stored in `User.fcmToken`. Refresh on `PushNotifications.addListener('registration')` and PATCH to `/user/fcm-token`.

### Capacitor build issues — checklist

1. `npx cap sync` after any plugin install
2. Android: check `AndroidManifest.xml` permissions for new plugins
3. iOS: check `Info.plist` usage descriptions
4. After Angular build: `npx nx build guidy-tourist && npx cap copy android`

---

## Architecture Decisions

### State management

- **Local/page state** → Angular signals
- **Shared reactive streams** → RxJS in `libs/data-access` services (BehaviorSubject/Subject)
- **No NgRx** unless complexity demands it — YAGNI

### Service pattern in data-access

```typescript
@Injectable({ providedIn: 'root' })
export class OrderService {
  private http = inject(HttpClient);
  private baseUrl = '/orders';

  getMyOrders(): Observable<Order[]> {
    return this.http.get<Order[]>(`${this.baseUrl}/my-orders`);
  }

  getPendingCount(): Promise<number> {
    return firstValueFrom(
      this.http.get<{ count: number }>(`${this.baseUrl}/pending-count`),
    ).then(r => r.count);
  }
}
```

### Cross-repo model changes

When changing a shared model (User, Order, Post, ChatSession):
1. Update `brujulo-api` schema first (source of truth)
2. Update `libs/models/src/<model>.ts` interface
3. Check if `brujulo-ws` uses same collection → update its schema
4. `npx nx build guidy-tourist guidy-guide` to catch type errors

---

## Mobile Performance

- Use `track` with `@for` on all lists — Ionic virtual scroll especially
- Avoid `(click)` on `ion-item` inside large lists — use `button` attribute + `detail` for native feel
- Images: use `ion-img` for lazy loading, set explicit dimensions
- `computed()` caches automatically — prefer over methods in templates
- `ionViewWillLeave` → unsubscribe from WebSocket events and location watchers

---

## Debugging Guide

### Stale data on back-navigation

Symptom: page shows old data after navigating back and returning. Root cause: `ngOnInit` doesn't re-fire — Ionic keeps the component alive.

Fix: move data loading to `ionViewWillEnter`.

### Change detection issues

If UI not updating: check signal mutation vs set.
```typescript
// Wrong — mutation, signal doesn't detect
this.items().push(newItem);

// Correct
this.items.update(list => [...list, newItem]);
```

### Capacitor plugin not found

```
Error: Plugin X not implemented on web
```
→ Plugin is native-only. Wrap with `Capacitor.isNativePlatform()` guard or use dynamic import.

### Android build fails after plugin install

```bash
npx cap sync android
cd android && ./gradlew clean
```

### Zone.js + signals mixing

Convert RxJS to signals at the service boundary:
```typescript
orders = toSignal(this.orderService.getMyOrders(), { initialValue: [] });
```

---

## Common Mistakes to Avoid

| Mistake | Fix |
|---------|-----|
| Shared service in `apps/*/shared/` | Move to `libs/data-access` |
| `ngOnInit` for page refresh data | Use `ionViewWillEnter` |
| Subscribe in constructor | Use `ngOnInit` or `ionViewWillEnter` + `takeUntilDestroyed` |
| Subscribe without unsubscribe | `takeUntilDestroyed()` or `toSignal()` |
| Mutating signal values directly | Use `.set()` or `.update()` |
| `new Service()` instead of `inject()` | Always use DI |
| `*ngFor`/`*ngIf` in new templates | Use `@for`/`@if` |
| Forgetting `npx cap sync` after plugin install | Always sync after install |
| Native plugin used without platform guard | Wrap with `Capacitor.isNativePlatform()` |
