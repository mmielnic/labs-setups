# 04 – Product Analytics

Product Analytics reads the events the RUM SDK already sends. There is no second SDK; the work is
in naming things well and keeping sessions clean.

## Prerequisites

| Requirement | Status in this lab |
|---|---|
| Browser SDK ≥ 4.2.0 | 5.0.0 |
| Product Analytics enabled for the team (`PRODUCT-ANALYTICS:ENABLE`, Data Admin / Platform Admin) | Enabled on 2026-11-30. While off, funnels, heatmaps and pathways return 412. |
| RUM data at High or Medium priority (not Low/Compliance) | No TCO RUM policies, so the default (Medium) applies |
| `PRODUCT-ANALYTICS:READ` to view, `:MANAGE` to save funnels | Standard roles have both |

After enabling it, the UI kept showing a "start integration" page until the browser was refreshed
and the application `rum-analytics-demo` was selected in the applications picker.

Sessions recorded **before** Product Analytics was enabled are not included.

## Named actions

Every click that matters carries a name, and most carry a JSON payload:

```jsx
// src/rum.js
export function action(name, payload) {
  const props = { 'data-cx-action-name': name };
  if (payload) props['data-cx-action-payload'] = JSON.stringify(payload);
  return props;
}

// a page
<button {...action('add_to_cart', { sku: p.sku, qty, value: p.price * qty })}>Add to cart</button>
```

| Action | Payload |
|---|---|
| `login` | `user_id`, `plan` |
| `filter_category` | `category` |
| `view_product` | `sku`, `category`, `price` |
| `add_to_cart` | `sku`, `qty`, `value` |
| `click_recommendation` | `from_sku`, `to_sku` |
| `remove_from_cart` | `sku`, `qty` |
| `begin_checkout` | `items`, `value` |
| `place_order` / `retry_order` | `value`, `items`, `shipping` |
| `logout`, `nav_cart`, `continue_shopping`, `shop_again`, ... | |

`data-cx-action-payload` needs SDK ≥ 4.7. Elements without a name appear as **Unnamed element**;
clicks on plain text are flagged as **dead clicks**.

## Funnels

Two funnels tell the story best:

| Funnel | Steps | Shows |
|---|---|---|
| **Purchase** | View product → `add_to_cart` → `begin_checkout` → Custom `funnel:purchase` | Drop-off at `begin_checkout` = cart abandoned; drop-off at the last step = payment declined |
| **Cart abandonment** | View product → `add_to_cart` → `remove_from_cart` | Its *converted* users are the ones who emptied their cart |

Points learned while building them:

- **Steps are required and ordered.** Adding `remove_from_cart` to the purchase funnel turns every
  buyer who never removed anything into a drop-off.
- **Use `funnel:purchase`, not the `place_order` click, as the final step.** A click counts even
  when the payment is declined; the custom event is only sent after the backend confirms the order.
- **Unique users vs Sessions.** Unique users counts a person once over the time range: a user who
  dropped off once but bought another time counts as converted. Use **Sessions** to see every
  abandoned visit.

### Verified numbers

On 2026-11-30, funnel `view_product → add_to_cart → remove_from_cart → begin_checkout →
place_order`, by sessions, last 24 h. The UI showed **14 → 14 → 6 → 2 → 2**. The same funnel
computed from raw `rum.events` gave 15 → 15 → 7 → 3 → 3. The one extra session was recorded before
Product Analytics was enabled and went through every step, which explains the difference of
exactly one.

## The one-browser gotcha

The drawer behind a funnel bar listed **only one user**, in both Sessions and Unique users view.

Cause: the SDK stores a random device ID in the browser's `localStorage` under `cx-fingerprint`,
and every event carries it as `fingerPrint`. All test users (11 sessions, 3 names) came from one
Chrome profile, so they shared one fingerprint, and Product Analytics treated them as one person.
(That it groups by fingerprint is an inference from this behaviour; the docs don't say.)

Fix for demos: **one browser per demo user**.

| User | Browser |
|---|---|
| Ada | normal Chrome window |
| Carl | incognito window, then close **all** incognito windows (they share storage) |
| Mae | a new incognito window, or Firefox / Safari |

With separate browsers, all converted users appeared in the drawer.

## Demo script

1. Ada (normal window): open `http://localhost:5173/?utm_source=newsletter`, view a product, add
   to cart, checkout, place the order.
2. Carl (incognito): view a product, add to cart, checkout, **close the window without paying**.
3. Mae (new incognito or another browser): view a product, add to cart, **remove it**, leave.
4. Wait a few minutes, then in **Product Analytics**:
   - **Funnels**: build the purchase funnel, switch to **Sessions**, click the drop-off region at
     `begin_checkout`, **Step dropped off → See all**, and play Carl's session replay.
   - Group the funnel by an attribute such as Browser, or filter by plan via user metadata.
   - **Heatmaps** on `/product/{sku}`: clicks on Add to cart and recommendations.
   - **Pathways**: Catalog → Product → Cart.
5. Open a checkout network request from the session and follow it to the backend trace
   ([05](05-backend-traces-logs.md)).
