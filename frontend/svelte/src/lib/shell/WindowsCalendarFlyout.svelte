<script lang="ts">
  import { monthGrid, sameDay, shiftMonth, weekdayLabels } from "./calendar-month.ts";
  import type { NotificationItem } from "./notifications-store.ts";

  let {
    now,
    notifications,
    onDismiss,
  }: {
    now: Date;
    notifications: readonly NotificationItem[];
    onDismiss: (id: string) => void;
  } = $props();

  let viewed = $state<{ year: number; month: number } | null>(null);
  let cursor = $derived(viewed ?? { year: now.getFullYear(), month: now.getMonth() });
  let cells = $derived(monthGrid(cursor.year, cursor.month));
  let title = $derived(new Date(cursor.year, cursor.month, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" }));

  function move(delta: number) {
    viewed = shiftMonth(cursor.year, cursor.month, delta);
  }
</script>

<section class="win-calendar" aria-label="Calendar">
  <header>
    <button type="button" aria-label="Previous month" onclick={() => move(-1)}>‹</button>
    <h2>{title}</h2>
    <button type="button" aria-label="Next month" onclick={() => move(1)}>›</button>
  </header>
  <div class="weekdays" aria-hidden="true">
    {#each weekdayLabels() as label (label)}<span>{label}</span>{/each}
  </div>
  <div class="days">
    {#each cells as cell (cell.key)}
      <span
        class:outside={!cell.inMonth}
        class:today={sameDay(cell.date, now)}
      >{cell.date.getDate()}</span>
    {/each}
  </div>
  <h3>Notifications</h3>
  {#if notifications.length === 0}
    <p class="empty">No notifications</p>
  {:else}
    <ul>
      {#each notifications as item (item.id)}
        <li>
          <strong>{item.title}</strong>
          {#if item.detail}<span>{item.detail}</span>{/if}
          <button type="button" onclick={() => onDismiss(item.id)}>Dismiss</button>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .win-calendar {
    position: absolute;
    right: 8px;
    bottom: calc(100% + 8px);
    z-index: 40;
    width: 18.5rem;
    padding: 12px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel-solid);
    color: var(--text);
    box-shadow: var(--shadow-pop);
  }
  header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  h2, h3 { margin: 0; font-size: 14px; font-weight: 600; }
  h3 { margin-top: 12px; }
  header button, li button {
    min-height: 28px;
    border: 0;
    border-radius: 4px;
    background: var(--fill);
    color: var(--text);
  }
  .weekdays, .days { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; }
  .weekdays { margin-top: 8px; color: var(--muted); font-size: 11px; text-align: center; }
  .days span {
    display: grid;
    place-items: center;
    min-height: 28px;
    border-radius: 4px;
    font-size: 12px;
  }
  .outside { color: var(--muted); }
  .today { background: var(--accent); color: var(--accent-text); font-weight: 600; }
  .empty { margin: 8px 0 0; color: var(--muted); font-size: 12px; }
  ul { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 6px; }
  li { display: grid; gap: 2px; font-size: 12px; }
</style>
