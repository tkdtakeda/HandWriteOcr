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

#[cfg(test)]
mod tests {
    use super::*;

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
