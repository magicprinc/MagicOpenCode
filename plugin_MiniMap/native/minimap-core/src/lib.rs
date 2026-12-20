//! Standalone Rust exercise for the timeline minimap idea.
//!
//! This crate is **not** loaded by the OpenCode GUI plugin (which is JavaScript /
//! Psychoscript). It models the geometry a future native Rune integration would
//! need: equal-order turn slices, bounded aggregation, hit testing, and
//! synthetic viewport/thumb bounds. It uses only the standard library.
#![forbid(unsafe_code)]

/// Maximum number of visible slices. `ui.canvas` allows 2,048 ops; 256 slices
/// plus a track and active tick remain well below that budget.
pub const MAX_SEGMENTS: usize = 256;

/// Role of a timeline row. Tool/Error exist for future verified host marks;
/// the current JS plugin never infers them.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    User,
    Assistant,
    Tool,
    Error,
}

/// One timeline turn or verified mark.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Turn {
    pub message_id: String,
    pub kind: Kind,
    pub text: String,
}

/// One laid-out minimap slice in normalized `[0, 1]` rail coordinates.
#[derive(Clone, Debug, PartialEq)]
pub struct Segment {
    pub index: usize,
    pub id: String,
    pub kind: Kind,
    pub count: usize,
    pub ids: Vec<String>,
    pub start: f32,
    pub end: f32,
}

/// A synthetic viewport fraction for exercising a native scrollbar thumb.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Viewport {
    pub top: f32,
    pub height: f32,
}

/// Thumb bounds in logical points along a rail of the given height.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Thumb {
    pub top: f32,
    pub height: f32,
}

fn is_finite(value: f32) -> bool {
    value.is_finite()
}

/// Aggregate contiguous turns into at most `max_segments` buckets while
/// preserving every original message id for anchor matching and jumps.
#[must_use]
pub fn aggregate(turns: &[Turn], max_segments: usize) -> Vec<Segment> {
    if turns.is_empty() || max_segments == 0 {
        return Vec::new();
    }

    let bucket_size = turns.len().div_ceil(max_segments).max(1);
    turns
        .chunks(bucket_size)
        .enumerate()
        .map(|(index, group)| {
            let id = group
                .first()
                .map(|turn| turn.message_id.clone())
                .unwrap_or_default();
            let kind = dominant_kind(group);
            let ids = group
                .iter()
                .map(|turn| turn.message_id.clone())
                .collect::<Vec<_>>();
            Segment {
                index,
                id,
                kind,
                count: group.len(),
                ids,
                start: 0.0,
                end: 0.0,
            }
        })
        .collect()
}

fn dominant_kind(group: &[Turn]) -> Kind {
    // Verified error/tool marks outrank role colors; otherwise use majority.
    let verified = group
        .iter()
        .map(|turn| &turn.kind)
        .find(|kind| matches!(kind, Kind::Error | Kind::Tool));
    if let Some(kind) = verified {
        return *kind;
    }
    let users = group.iter().filter(|turn| turn.kind == Kind::User).count();
    if users * 2 >= group.len() {
        Kind::User
    } else {
        Kind::Assistant
    }
}

/// Lay out equal-height turn-order slices with a small gap when space allows.
#[must_use]
pub fn layout(turns: &[Turn], max_segments: usize) -> Vec<Segment> {
    let mut segments = aggregate(turns, max_segments.min(MAX_SEGMENTS));
    let count = segments.len();
    if count == 0 {
        return segments;
    }

    let count_f = count as f32;
    let gap_units = if count > 120 {
        0.0
    } else if count > 32 {
        1.0
    } else {
        2.0
    };
    let height = (1000.0 - gap_units * (count_f - 1.0)) / count_f;

    for segment in &mut segments {
        let index_f = segment.index as f32;
        let start_units = index_f * (height + gap_units);
        segment.start = start_units / 1000.0;
        segment.end = (start_units + height) / 1000.0;
    }
    segments
}

fn clamp_unit(value: f32) -> f32 {
    if is_finite(value) {
        value.clamp(0.0, 1.0)
    } else {
        0.0
    }
}

/// Find the slice containing normalized `y`, or the nearest slice for gaps/out-of-range.
#[must_use]
pub fn hit_test(segments: &[Segment], y: f32) -> Option<&Segment> {
    let y = clamp_unit(y);
    let mut nearest = segments.first()?;
    let mut nearest_distance = f32::INFINITY;
    for segment in segments {
        if y >= segment.start && y <= segment.end {
            return Some(segment);
        }
        let distance = if y < segment.start {
            segment.start - y
        } else if y > segment.end {
            y - segment.end
        } else {
            0.0
        };
        if distance < nearest_distance {
            nearest = segment;
            nearest_distance = distance;
        }
    }
    Some(nearest)
}

/// Index of the slice whose ids include the host's active message anchor.
#[must_use]
pub fn active_segment(segments: &[Segment], message_id: &str) -> Option<usize> {
    if message_id.is_empty() {
        return None;
    }
    segments.iter().position(|segment| {
        segment.id == message_id || segment.ids.iter().any(|id| id == message_id)
    })
}

/// Synthetic viewport thumb bounds in logical points. This is an exercise for a
/// native scrollbar; the JS overlay does not call it and never fakes a viewport.
#[must_use]
pub fn thumb_bounds(viewport: Viewport, rail_height: f32) -> Thumb {
    let rail = if is_finite(rail_height) && rail_height > 0.0 {
        rail_height
    } else {
        0.0
    };
    let height = clamp_unit(viewport.height);
    let top = clamp_unit(viewport.top).min(1.0 - height);
    Thumb {
        top: top * rail,
        height: height * rail,
    }
}

/// Map a pointer offset (logical points) to a viewport top, keeping the thumb
/// centered under the pointer and clamped to `[0, 1 - height]`.
#[must_use]
pub fn drag_thumb(pointer_y: f32, viewport_height: f32, rail_height: f32) -> f32 {
    if !is_finite(pointer_y)
        || !is_finite(viewport_height)
        || !is_finite(rail_height)
        || rail_height <= 0.0
    {
        return 0.0;
    }
    let height = clamp_unit(viewport_height);
    let center = pointer_y / rail_height;
    let top = center - height / 2.0;
    if !is_finite(top) {
        0.0
    } else {
        top.clamp(0.0, (1.0 - height).max(0.0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn turns(count: usize) -> Vec<Turn> {
        (0..count)
            .map(|index| Turn {
                message_id: format!("m{index}"),
                kind: if index % 2 == 0 {
                    Kind::User
                } else {
                    Kind::Assistant
                },
                text: format!("message {index}"),
            })
            .collect()
    }

    #[test]
    fn equal_slices_fill_the_rail_in_turn_order() {
        let segments = layout(&turns(4), MAX_SEGMENTS);
        assert_eq!(segments.len(), 4);
        assert!((segments[0].start - 0.0).abs() < 1e-6);
        assert!((segments[3].end - 1.0).abs() < 1e-6);
        let first_height = segments[0].end - segments[0].start;
        for pair in segments.windows(2) {
            let left = pair[0].end - pair[0].start;
            let right = pair[1].end - pair[1].start;
            assert!((left - right).abs() < 1e-6);
            assert!(pair[1].start > pair[0].end);
        }
        assert!((first_height - (segments[1].end - segments[1].start)).abs() < 1e-6);
        assert!(layout(&[], MAX_SEGMENTS).is_empty());
    }

    #[test]
    fn ten_thousand_turns_stay_within_the_draw_budget_and_keep_ids() {
        let source = turns(10_000);
        let segments = layout(&source, MAX_SEGMENTS);
        assert!(segments.len() <= MAX_SEGMENTS);
        let total: usize = segments.iter().map(|segment| segment.count).sum();
        assert_eq!(total, source.len());
        let ids: Vec<&str> = segments
            .iter()
            .flat_map(|segment| segment.ids.iter().map(String::as_str))
            .collect();
        assert_eq!(ids.len(), source.len());
        assert_eq!(ids.first().copied(), Some("m0"));
        assert_eq!(ids.last().copied(), Some("m9999"));
        assert!((segments.last().unwrap().end - 1.0).abs() < 1e-6);
    }

    #[test]
    fn verified_marks_outrank_role_majority_in_a_bucket() {
        let mut source = turns(4);
        source[3].kind = Kind::Error;
        let segments = layout(&source, 2);
        assert_eq!(segments.len(), 2);
        assert_eq!(segments[1].kind, Kind::Error);
    }

    #[test]
    fn hit_test_handles_edges_gaps_and_out_of_range_values() {
        let segments = layout(&turns(2), MAX_SEGMENTS);
        assert_eq!(hit_test(&segments, 0.0).map(|s| s.index), Some(0));
        assert_eq!(hit_test(&segments, 1.0).map(|s| s.index), Some(1));
        let gap = (segments[0].end + segments[1].start) / 2.0;
        assert_eq!(hit_test(&segments, gap).map(|s| s.index), Some(0));
        assert_eq!(hit_test(&segments, -5.0).map(|s| s.index), Some(0));
        assert_eq!(hit_test(&segments, 5.0).map(|s| s.index), Some(1));
        assert_eq!(hit_test(&segments, f32::NAN).map(|s| s.index), Some(0));
        assert!(hit_test(&[], 0.5).is_none());
    }

    #[test]
    fn active_segment_matches_exact_aggregated_and_missing_ids() {
        let segments = layout(&turns(1000), MAX_SEGMENTS);
        assert_eq!(active_segment(&segments, "m0"), Some(0));
        assert_eq!(active_segment(&segments, "m999"), Some(segments.len() - 1));
        assert_eq!(active_segment(&segments, "missing"), None);
        assert_eq!(active_segment(&segments, ""), None);
    }

    #[test]
    fn thumb_bounds_clamp_and_scale() {
        let bounds = thumb_bounds(
            Viewport {
                top: 0.5,
                height: 0.25,
            },
            400.0,
        );
        assert!((bounds.top - 200.0).abs() < 1e-4);
        assert!((bounds.height - 100.0).abs() < 1e-4);

        let bottom = thumb_bounds(
            Viewport {
                top: 5.0,
                height: 0.25,
            },
            400.0,
        );
        assert!((bottom.top - 300.0).abs() < 1e-4);

        let whole = thumb_bounds(
            Viewport {
                top: -2.0,
                height: 9.0,
            },
            300.0,
        );
        assert_eq!(whole.top, 0.0);
        assert!((whole.height - 300.0).abs() < 1e-4);

        let invalid = thumb_bounds(
            Viewport {
                top: f32::NAN,
                height: 0.5,
            },
            0.0,
        );
        assert_eq!(
            invalid,
            Thumb {
                top: 0.0,
                height: 0.0
            }
        );
    }

    #[test]
    fn drag_thumb_centers_and_clamps() {
        let top = drag_thumb(200.0, 0.25, 400.0);
        assert!((top - 0.375).abs() < 1e-5);
        assert_eq!(drag_thumb(-100.0, 0.25, 400.0), 0.0);
        assert!((drag_thumb(1000.0, 0.25, 400.0) - 0.75).abs() < 1e-5);
        assert_eq!(drag_thumb(200.0, 0.25, 0.0), 0.0);
        assert_eq!(drag_thumb(f32::NAN, 0.25, 400.0), 0.0);
    }
}
