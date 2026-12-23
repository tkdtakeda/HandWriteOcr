//! 読む順番に並べる。

use crate::types::Rect;

/// 上から下、同じ高さなら左から右。返り値は元の番号の並び
pub fn reading_order(rects: &[Rect]) -> Vec<usize> {
    let mut idx: Vec<usize> = (0..rects.len()).collect();
    idx.sort_by(|&a, &b| rects[a].y.total_cmp(&rects[b].y));
    let mut rows: Vec<Vec<usize>> = Vec::new();
    for i in idx {
        let r = &rects[i];
        // 高さの半分以上が重なっていれば同じ段とみなす
        let same = rows.iter_mut().rev().take(3).find(|row| {
            let base = &rects[row[0]];
            let overlap = r.bottom().min(base.bottom()) - r.y.max(base.y);
            overlap > r.h.min(base.h) * 0.5 && r.h.max(base.h) < r.h.min(base.h) * 3.0
        });
        match same {
            Some(row) => row.push(i),
            None => rows.push(vec![i]),
        }
    }
    for row in &mut rows {
        row.sort_by(|&a, &b| rects[a].x.total_cmp(&rects[b].x));
    }
    rows.into_iter().flatten().collect()
}

/// 縦に長い行のほうが多ければ、縦書きとみなす。1 文字だけの枠は向きが分からないので数えない
pub fn is_vertical(rects: &[Rect]) -> bool {
    let length = |tall: bool| -> f32 {
        let long = |r: &&Rect| if tall { r.h > r.w * 1.5 } else { r.w > r.h * 1.5 };
        rects.iter().filter(long).map(|r| r.w.max(r.h) / r.w.min(r.h).max(1.0)).sum()
    };
    length(true) > length(false)
}

/// 縦書きの順番。上の段から、段の中では右の行から左へ、同じ行なら上から下
pub fn vertical_order(rects: &[Rect]) -> Vec<usize> {
    let mut idx: Vec<usize> = (0..rects.len()).collect();
    idx.sort_by(|&a, &b| rects[a].y.total_cmp(&rects[b].y));
    // 横に通った空白があれば、そこで段（題名と本文など）が分かれる
    let mut tiers: Vec<(f32, Vec<usize>)> = Vec::new();
    for i in idx {
        let r = &rects[i];
        match tiers.last_mut() {
            Some((bottom, tier)) if r.y < *bottom + r.w.min(r.h) * 0.3 => {
                *bottom = bottom.max(r.bottom());
                tier.push(i);
            }
            _ => tiers.push((r.bottom(), vec![i])),
        }
    }
    tiers.into_iter().flat_map(|(_, tier)| right_to_left(rects, tier)).collect()
}

fn right_to_left(rects: &[Rect], mut tier: Vec<usize>) -> Vec<usize> {
    tier.sort_by(|&a, &b| rects[b].right().total_cmp(&rects[a].right()));
    let mut columns: Vec<Vec<usize>> = Vec::new();
    for i in tier {
        let r = &rects[i];
        let same = columns.last_mut().filter(|c| {
            let base = &rects[c[0]];
            r.right().min(base.right()) - r.x.max(base.x) > r.w.min(base.w) * 0.5
        });
        match same {
            Some(c) => c.push(i),
            None => columns.push(vec![i]),
        }
    }
    for c in &mut columns {
        c.sort_by(|&a, &b| rects[a].y.total_cmp(&rects[b].y));
    }
    columns.into_iter().flatten().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vertical_lines_run_from_right_to_left() {
        let r = [
            Rect::new(100.0, 100.0, 40.0, 500.0),
            Rect::new(300.0, 100.0, 40.0, 200.0),
            Rect::new(302.0, 340.0, 40.0, 200.0), // 同じ行の続き
            Rect::new(200.0, 105.0, 40.0, 300.0),
            Rect::new(80.0, 20.0, 260.0, 40.0), // 横書きの題名
        ];
        assert!(is_vertical(&r));
        assert_eq!(vertical_order(&r), vec![4, 1, 2, 3, 0]);
    }

    #[test]
    fn single_characters_do_not_decide_direction() {
        assert!(!is_vertical(&[Rect::new(0.0, 0.0, 40.0, 44.0), Rect::new(0.0, 60.0, 200.0, 40.0)]));
        assert!(!is_vertical(&[]));
    }

    #[test]
    fn slightly_tilted_row_stays_left_to_right() {
        let r = [
            Rect::new(300.0, 98.0, 100.0, 30.0),
            Rect::new(10.0, 104.0, 100.0, 30.0),
            Rect::new(10.0, 20.0, 80.0, 30.0),
        ];
        assert_eq!(reading_order(&r), vec![2, 1, 0]);
    }
}
