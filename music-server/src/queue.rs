//! Pure queue rules, kept free of Songbird so they can be unit tested.
use std::collections::VecDeque;

use rand::{seq::SliceRandom, Rng};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Loop {
    Off,
    Track,
    Queue,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum EndReason {
    Finished,
    Skipped,
    Stopped,
}

/// Where the ended track went (the caller must invalidate any prefetch when the queue front changed).
#[derive(PartialEq, Eq, Debug)]
pub enum Requeue {
    Dropped,
    Front,
    Back,
}

/// Decide what happens to a track that just ended, according to the loop mode.
///
/// - Track loop: a finished track plays again; skipping moves on.
/// - Queue loop: finished and skipped tracks go to the back of the queue.
/// - Errored or explicitly stopped tracks are never re-queued (no endless failure loops).
pub fn requeue_after_end<T>(
    queue: &mut VecDeque<T>,
    mode: Loop,
    reason: EndReason,
    errored: bool,
    track: T,
) -> Requeue {
    if errored {
        return Requeue::Dropped;
    }
    match (mode, reason) {
        (Loop::Track, EndReason::Finished) => {
            queue.push_front(track);
            Requeue::Front
        }
        (Loop::Queue, EndReason::Finished | EndReason::Skipped) => {
            queue.push_back(track);
            Requeue::Back
        }
        _ => Requeue::Dropped,
    }
}

/// Most tracks kept in the per-session history behind Previous.
pub const HISTORY_MAX: usize = 50;
/// Past this much playback, Previous restarts the current track instead of going back.
pub const PREVIOUS_RESTART_MS: u64 = 3000;

/// Record a started track, dropping the oldest entry beyond `max`.
pub fn push_history<T>(history: &mut VecDeque<T>, track: T, max: usize) {
    history.push_back(track);
    while history.len() > max {
        history.pop_front();
    }
}

#[derive(PartialEq, Eq, Debug)]
pub enum PreviousAction {
    Restart,
    GoBack,
}

/// Restart when the track has played past the threshold or there is nothing to go back to.
/// A track still being matched counts as position 0.
pub fn previous_action(position_ms: u64, has_previous: bool) -> PreviousAction {
    if position_ms > PREVIOUS_RESTART_MS || !has_previous {
        PreviousAction::Restart
    } else {
        PreviousAction::GoBack
    }
}

/// Pop the track to go back to. The current track's own entry (on top, unless it is still pending
/// and has none) is discarded first; the previous one is popped too because it re-enters the
/// history when it starts again.
pub fn go_back<T>(history: &mut VecDeque<T>, current_recorded: bool) -> Option<T> {
    if current_recorded {
        history.pop_back()?;
    }
    history.pop_back()
}

/// Queue after going back: the previous track first, then the track it replaced (if any), then
/// the rest. No loop-mode re-append: this is not a skip.
pub fn queue_after_previous<T>(queue: &mut VecDeque<T>, current: Option<T>, previous: T) {
    if let Some(current) = current {
        queue.push_front(current);
    }
    queue.push_front(previous);
}

/// Start offset for a track of `duration_ms` (0 = unknown): an offset at or past the end is 0.
pub fn clamp_start_offset(start_ms: u64, duration_ms: u64) -> u64 {
    if duration_ms > 0 && start_ms >= duration_ms {
        0
    } else {
        start_ms
    }
}

/// Where newly added tracks go in the queue.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Placement {
    #[default]
    End,
    /// Before every queued track.
    Next,
    /// Like `Next`, and the current track ends right away (as a skip).
    Now,
}

#[derive(PartialEq, Eq, Debug)]
pub struct Added {
    pub added: u32,
    /// Items that did not fit under the queue limit.
    pub skipped: u32,
}

#[derive(PartialEq, Eq, Debug)]
pub struct QueueFull;

/// Append as many `items` as fit under `max`. Fails only when there is no room at all.
pub fn add_with_limit<T>(queue: &mut VecDeque<T>, mut items: Vec<T>, max: usize) -> Result<Added, QueueFull> {
    let room = max.saturating_sub(queue.len());
    if room == 0 {
        return Err(QueueFull);
    }
    let skipped = items.len().saturating_sub(room);
    items.truncate(room);
    let added = items.len();
    queue.extend(items);
    Ok(Added { added: added as u32, skipped: skipped as u32 })
}

/// Like [`add_with_limit`], but the items go before every queued one (keeping their own order).
pub fn add_front_with_limit<T>(queue: &mut VecDeque<T>, mut items: Vec<T>, max: usize) -> Result<Added, QueueFull> {
    let room = max.saturating_sub(queue.len());
    if room == 0 {
        return Err(QueueFull);
    }
    let skipped = items.len().saturating_sub(room);
    items.truncate(room);
    let added = items.len();
    for item in items.into_iter().rev() {
        queue.push_front(item);
    }
    Ok(Added { added: added as u32, skipped: skipped as u32 })
}

/// Add `items` at `placement`, respecting the queue limit.
///
/// `pending` means the queue front is a track that is about to start (still being matched, so it
/// is not "current" yet): `Next` then goes right behind it instead of before it.
pub fn add_at<T>(
    queue: &mut VecDeque<T>,
    mut items: Vec<T>,
    max: usize,
    placement: Placement,
    pending: bool,
) -> Result<Added, QueueFull> {
    match placement {
        Placement::End => add_with_limit(queue, items, max),
        Placement::Now => add_front_with_limit(queue, items, max),
        Placement::Next if pending && !queue.is_empty() => {
            let room = max.saturating_sub(queue.len());
            if room == 0 {
                return Err(QueueFull);
            }
            let skipped = items.len().saturating_sub(room);
            items.truncate(room);
            let added = items.len();
            let tail = queue.split_off(1);
            queue.extend(items);
            queue.extend(tail);
            Ok(Added { added: added as u32, skipped: skipped as u32 })
        }
        Placement::Next => add_front_with_limit(queue, items, max),
    }
}

/// The `position` a play call reports: 0 when the first added track starts right away, otherwise
/// its 1-based place in the queue as clients see it. `queued_before` is the queue length before
/// adding. `idle` means nothing is playing and nothing is about to start; `pending` means the
/// queue front is about to start (it still counts as position 1 of the queue).
pub fn start_position(idle: bool, pending: bool, queued_before: usize, placement: Placement) -> u32 {
    match placement {
        Placement::Now => 0,
        Placement::Next if pending => 2,
        Placement::Next => u32::from(!idle),
        Placement::End if idle && queued_before == 0 => 0,
        Placement::End => queued_before as u32 + 1,
    }
}

/// Remove by 1-based position (1 = next track).
pub fn remove_at<T>(queue: &mut VecDeque<T>, position: u32) -> Option<T> {
    let idx = (position as usize).checked_sub(1)?;
    queue.remove(idx)
}

/// Move the track at 1-based position `from` so it ends up at position `to`; the tracks in
/// between shift by one. `Some(true)` when the order changed, `Some(false)` for `from == to`,
/// `None` when either position is outside the queue.
pub fn move_to<T>(queue: &mut VecDeque<T>, from: u32, to: u32) -> Option<bool> {
    let len = queue.len();
    let from = (from as usize).checked_sub(1).filter(|i| *i < len)?;
    let to = (to as usize).checked_sub(1).filter(|i| *i < len)?;
    if from == to {
        return Some(false);
    }
    let track = queue.remove(from)?;
    queue.insert(to, track);
    Some(true)
}

pub fn shuffle<T>(queue: &mut VecDeque<T>, rng: &mut impl Rng) {
    queue.make_contiguous().shuffle(rng);
}

#[cfg(test)]
mod tests {
    use super::*;
    use rand::{rngs::StdRng, SeedableRng};

    fn q(items: &[u32]) -> VecDeque<u32> {
        items.iter().copied().collect()
    }

    #[test]
    fn loop_off_drops_ended_tracks() {
        let mut queue = q(&[2, 3]);
        for reason in [EndReason::Finished, EndReason::Skipped, EndReason::Stopped] {
            assert_eq!(requeue_after_end(&mut queue, Loop::Off, reason, false, 1), Requeue::Dropped);
        }
        assert_eq!(queue, q(&[2, 3]));
    }

    #[test]
    fn loop_track_replays_finished_but_not_skipped() {
        let mut queue = q(&[2, 3]);
        assert_eq!(requeue_after_end(&mut queue, Loop::Track, EndReason::Finished, false, 1), Requeue::Front);
        assert_eq!(queue, q(&[1, 2, 3]));

        let mut queue = q(&[2, 3]);
        assert_eq!(requeue_after_end(&mut queue, Loop::Track, EndReason::Skipped, false, 1), Requeue::Dropped);
        assert_eq!(queue, q(&[2, 3]));
    }

    #[test]
    fn loop_queue_rotates_finished_and_skipped_tracks() {
        for reason in [EndReason::Finished, EndReason::Skipped] {
            let mut queue = q(&[2, 3]);
            assert_eq!(requeue_after_end(&mut queue, Loop::Queue, reason, false, 1), Requeue::Back);
            assert_eq!(queue, q(&[2, 3, 1]));
        }
    }

    #[test]
    fn stopped_tracks_are_never_requeued() {
        for mode in [Loop::Track, Loop::Queue] {
            let mut queue = q(&[2]);
            assert_eq!(requeue_after_end(&mut queue, mode, EndReason::Stopped, false, 1), Requeue::Dropped);
            assert_eq!(queue, q(&[2]));
        }
    }

    #[test]
    fn errored_tracks_are_never_requeued() {
        for mode in [Loop::Off, Loop::Track, Loop::Queue] {
            let mut queue = q(&[2]);
            assert_eq!(requeue_after_end(&mut queue, mode, EndReason::Finished, true, 1), Requeue::Dropped);
            assert_eq!(queue, q(&[2]));
        }
    }

    #[test]
    fn add_appends_when_there_is_room() {
        let mut queue = q(&[1]);
        assert_eq!(add_with_limit(&mut queue, vec![2, 3], 10), Ok(Added { added: 2, skipped: 0 }));
        assert_eq!(queue, q(&[1, 2, 3]));
    }

    #[test]
    fn add_truncates_to_the_limit_and_reports_the_rest() {
        let mut queue = q(&[1, 2]);
        assert_eq!(add_with_limit(&mut queue, vec![3, 4, 5, 6], 4), Ok(Added { added: 2, skipped: 2 }));
        assert_eq!(queue, q(&[1, 2, 3, 4]));
    }

    #[test]
    fn add_to_a_full_queue_fails_without_changes() {
        let mut queue = q(&[1, 2]);
        assert_eq!(add_with_limit(&mut queue, vec![3], 2), Err(QueueFull));
        assert_eq!(queue, q(&[1, 2]));
    }

    #[test]
    fn add_front_keeps_the_order_of_the_new_items_before_the_old_ones() {
        let mut queue = q(&[1, 2]);
        assert_eq!(add_front_with_limit(&mut queue, vec![7, 8, 9], 10), Ok(Added { added: 3, skipped: 0 }));
        assert_eq!(queue, q(&[7, 8, 9, 1, 2]));
    }

    #[test]
    fn add_front_truncates_to_the_limit_and_fails_when_full() {
        let mut queue = q(&[1, 2]);
        assert_eq!(add_front_with_limit(&mut queue, vec![7, 8, 9], 3), Ok(Added { added: 1, skipped: 2 }));
        assert_eq!(queue, q(&[7, 1, 2]));
        assert_eq!(add_front_with_limit(&mut queue, vec![5], 3), Err(QueueFull));
        assert_eq!(queue, q(&[7, 1, 2]));
    }

    #[test]
    fn add_at_follows_the_placement() {
        for (placement, expected) in [
            (Placement::End, q(&[1, 2, 8, 9])),
            (Placement::Next, q(&[8, 9, 1, 2])),
            (Placement::Now, q(&[8, 9, 1, 2])),
        ] {
            let mut queue = q(&[1, 2]);
            assert!(add_at(&mut queue, vec![8, 9], 10, placement, false).is_ok());
            assert_eq!(queue, expected, "{placement:?}");
        }
    }

    #[test]
    fn reported_position_is_zero_only_when_the_track_starts_now() {
        use Placement::{End, Next, Now};
        assert_eq!(start_position(false, false, 3, End), 4);
        assert_eq!(start_position(false, false, 3, Next), 1);
        assert_eq!(start_position(false, false, 3, Now), 0);
        assert_eq!(start_position(true, false, 0, End), 0);
        assert_eq!(start_position(true, false, 0, Next), 0);
        assert_eq!(start_position(true, false, 0, Now), 0);
        // A front track is about to start (being matched): it is position 1 of the queue, so an
        // appended track is behind it and a "next" track right after it; only "now" starts at once.
        assert_eq!(start_position(false, true, 1, End), 2);
        assert_eq!(start_position(false, true, 3, End), 4);
        assert_eq!(start_position(false, true, 3, Next), 2);
        assert_eq!(start_position(false, true, 3, Now), 0);
    }

    #[test]
    fn next_goes_behind_a_pending_front_track() {
        for (placement, expected) in [
            (Placement::End, q(&[1, 2, 8, 9])),
            (Placement::Next, q(&[1, 8, 9, 2])),
            (Placement::Now, q(&[8, 9, 1, 2])),
        ] {
            let mut queue = q(&[1, 2]);
            assert!(add_at(&mut queue, vec![8, 9], 10, placement, true).is_ok());
            assert_eq!(queue, expected, "{placement:?}");
        }
        let mut queue = q(&[1, 2]);
        assert_eq!(add_at(&mut queue, vec![8, 9], 3, Placement::Next, true), Ok(Added { added: 1, skipped: 1 }));
        assert_eq!(queue, q(&[1, 8, 2]));
        assert_eq!(add_at(&mut queue, vec![7], 3, Placement::Next, true), Err(QueueFull));
    }

    /// Playing the track at `position` now: it moves to the front, then the current track ends as
    /// skipped and the front plays. Returns what is upcoming right after that hand-over.
    fn after_play_queued(mode: Loop, position: u32) -> Option<VecDeque<u32>> {
        let mut queue = q(&[2, 3, 4]);
        move_to(&mut queue, position, 1)?;
        requeue_after_end(&mut queue, mode, EndReason::Skipped, false, 1);
        let started = queue.pop_front().expect("something starts");
        assert_eq!(started, [2, 3, 4][position as usize - 1], "the chosen track starts");
        Some(queue)
    }

    #[test]
    fn play_queued_starts_the_chosen_track_in_every_loop_mode() {
        // Off and Track: the skipped current track is dropped (a skip never repeats it).
        assert_eq!(after_play_queued(Loop::Off, 3), Some(q(&[2, 3])));
        assert_eq!(after_play_queued(Loop::Track, 3), Some(q(&[2, 3])));
        // Queue: the current track goes to the back, after the tracks that were already waiting.
        assert_eq!(after_play_queued(Loop::Queue, 3), Some(q(&[2, 3, 1])));
        assert_eq!(after_play_queued(Loop::Queue, 1), Some(q(&[3, 4, 1])));
    }

    #[test]
    fn play_queued_out_of_range_changes_nothing() {
        assert_eq!(after_play_queued(Loop::Off, 4), None);
        assert_eq!(after_play_queued(Loop::Off, 0), None);
    }

    #[test]
    fn history_is_bounded_and_drops_the_oldest() {
        let mut h: VecDeque<u32> = VecDeque::new();
        for n in 1..=(HISTORY_MAX as u32 + 5) {
            push_history(&mut h, n, HISTORY_MAX);
        }
        assert_eq!(h.len(), HISTORY_MAX);
        assert_eq!((h.front().copied(), h.back().copied()), (Some(6), Some(HISTORY_MAX as u32 + 5)));
        h.clear();
        assert!(h.is_empty());
    }

    #[test]
    fn previous_restarts_after_three_seconds_or_without_history() {
        assert_eq!(previous_action(0, true), PreviousAction::GoBack);
        assert_eq!(previous_action(3000, true), PreviousAction::GoBack);
        assert_eq!(previous_action(3001, true), PreviousAction::Restart);
        assert_eq!(previous_action(0, false), PreviousAction::Restart);
        assert_eq!(previous_action(5000, false), PreviousAction::Restart);
    }

    #[test]
    fn going_back_walks_through_the_history() {
        let mut h = q(&[1, 2, 3]); // 3 is playing
        assert_eq!(go_back(&mut h, true), Some(2));
        assert_eq!(h, q(&[1]));
        h.push_back(2); // 2 started again
        assert_eq!(go_back(&mut h, true), Some(1));
        assert_eq!(h, q(&[]));
        // A pending front has no entry of its own: the top entry is the previous track.
        let mut h = q(&[1, 2]);
        assert_eq!(go_back(&mut h, false), Some(2));
        assert_eq!(h, q(&[1]));
        assert_eq!(go_back(&mut q(&[]), false), None);
    }

    #[test]
    fn previous_puts_the_current_track_back_without_loop_re_append() {
        // The loop mode is not consulted at all, so the result is the same in every mode.
        let mut queue = q(&[4, 5]);
        queue_after_previous(&mut queue, Some(3), 2);
        assert_eq!(queue.pop_front(), Some(2), "the previous track starts");
        assert_eq!(queue, q(&[3, 4, 5]), "current first, nothing appended at the back");
        let mut queue = q(&[4]); // pending front stays where it is
        queue_after_previous(&mut queue, None, 2);
        assert_eq!(queue, q(&[2, 4]));
    }

    #[test]
    fn start_offset_is_clamped_to_the_duration() {
        assert_eq!(clamp_start_offset(0, 1000), 0);
        assert_eq!(clamp_start_offset(999, 1000), 999);
        assert_eq!(clamp_start_offset(1000, 1000), 0);
        assert_eq!(clamp_start_offset(5000, 1000), 0);
        assert_eq!(clamp_start_offset(5000, 0), 5000, "unknown duration: trust the client");
    }

    #[test]
    fn remove_uses_one_based_positions() {
        let mut queue = q(&[10, 20, 30]);
        assert_eq!(remove_at(&mut queue, 0), None);
        assert_eq!(remove_at(&mut queue, 4), None);
        assert_eq!(remove_at(&mut queue, 1), Some(10));
        assert_eq!(remove_at(&mut queue, 2), Some(30));
        assert_eq!(queue, q(&[20]));
    }

    #[test]
    fn move_to_shifts_the_tracks_in_between() {
        let mut queue = q(&[1, 2, 3, 4]);
        assert_eq!(move_to(&mut queue, 1, 3), Some(true)); // forward
        assert_eq!(queue, q(&[2, 3, 1, 4]));
        assert_eq!(move_to(&mut queue, 4, 2), Some(true)); // backward
        assert_eq!(queue, q(&[2, 4, 3, 1]));
        assert_eq!(move_to(&mut queue, 1, 4), Some(true)); // front to back
        assert_eq!(queue, q(&[4, 3, 1, 2]));
        assert_eq!(move_to(&mut queue, 4, 1), Some(true)); // back to front
        assert_eq!(queue, q(&[2, 4, 3, 1]));
    }

    #[test]
    fn move_to_the_same_position_is_a_no_op() {
        let mut queue = q(&[1, 2, 3]);
        assert_eq!(move_to(&mut queue, 2, 2), Some(false));
        assert_eq!(queue, q(&[1, 2, 3]));
    }

    #[test]
    fn move_out_of_range_changes_nothing() {
        let mut queue = q(&[1, 2, 3]);
        for (from, to) in [(0, 1), (1, 0), (4, 1), (1, 4), (0, 0), (9, 9)] {
            assert_eq!(move_to(&mut queue, from, to), None, "{from}->{to}");
        }
        assert_eq!(move_to(&mut q(&[]), 1, 1), None);
        assert_eq!(queue, q(&[1, 2, 3]));
    }

    #[test]
    fn shuffle_keeps_the_same_tracks() {
        let mut queue: VecDeque<u32> = (1..=50).collect();
        shuffle(&mut queue, &mut StdRng::seed_from_u64(7));
        let mut sorted: Vec<u32> = queue.iter().copied().collect();
        assert_ne!(queue, (1..=50).collect::<VecDeque<_>>(), "order should change");
        sorted.sort_unstable();
        assert_eq!(sorted, (1..=50).collect::<Vec<_>>());
    }
}
