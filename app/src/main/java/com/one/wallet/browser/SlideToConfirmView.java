package com.one.wallet.browser;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.util.TypedValue;
import android.view.MotionEvent;
import android.view.View;
import android.view.animation.LinearInterpolator;

/**
 * Slide-to-confirm control of the dApp confirmation sheet.
 *
 * Drawn and handled natively (not inside the page) so a page can neither see nor trigger it. A drag that reaches 85 %
 * of the track confirms; a shorter drag springs back. After confirming the control shows "Processing…" until the
 * owner calls {@link #reset()} (the request failed or got no answer).
 */
public class SlideToConfirmView extends View {

    public interface OnConfirmedListener { void onConfirmed(); }

    // tone -> { track, fill / thumb ring / icon, label }
    private static final int INFO = 0, OK = 1, WARN = 2, DANGER = 3;
    private static final int[][] COLORS = {
        { 0xFFE3E3F9, 0xFF5B5BF0, 0xFF4A46C8 },
        { 0xFFD6F3E7, 0xFF10B981, 0xFF0A7A56 },
        { 0xFFFBECCB, 0xFFD99A06, 0xFF8A5A00 },
        { 0xFFFBDEDE, 0xFFDC2626, 0xFFB91C1C }
    };

    private final float density;
    private final float thumb;        // thumb diameter (56 dp)
    private final float ring;         // thumb ring width (4 dp)
    private final float labelInset;   // the label is centred in the area right of this inset (48 dp)
    private final int track, accent, labelColor;
    private final String label;

    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint labelPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint iconPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF rect = new RectF();
    private final Path chevrons = new Path();
    private final Path spinner = new Path();

    private float offset = 0f;
    private float maxOffset = 0f;
    private float downX, startOffset;
    private boolean dragging, processing;
    private float spin = 0f;
    private ValueAnimator moveAnim, spinAnim;
    private OnConfirmedListener listener;

    public SlideToConfirmView(Context ctx, String tone, String label) {
        super(ctx);
        density = ctx.getResources().getDisplayMetrics().density;
        thumb = 56f * density;
        ring = 4f * density;
        labelInset = 48f * density;
        int t = "ok".equals(tone) ? OK : "warn".equals(tone) ? WARN : "danger".equals(tone) ? DANGER : INFO;
        track = COLORS[t][0];
        accent = COLORS[t][1];
        labelColor = COLORS[t][2];
        this.label = (label == null || label.isEmpty()) ? "Slide to confirm" : label;

        labelPaint.setTextSize(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 15f, ctx.getResources().getDisplayMetrics()));
        labelPaint.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        labelPaint.setTextAlign(Paint.Align.LEFT);

        iconPaint.setStyle(Paint.Style.STROKE);
        iconPaint.setStrokeWidth(2f);              // in the 24 x 24 icon space, scaled when drawn
        iconPaint.setStrokeCap(Paint.Cap.ROUND);
        iconPaint.setStrokeJoin(Paint.Join.ROUND);

        // Tabler "chevrons-right"
        chevrons.moveTo(7f, 7f); chevrons.lineTo(12f, 12f); chevrons.lineTo(7f, 17f);
        chevrons.moveTo(13f, 7f); chevrons.lineTo(18f, 12f); chevrons.lineTo(13f, 17f);
        // Tabler "loader-2": three quarters of a circle
        spinner.addArc(new RectF(3f, 3f, 21f, 21f), -90f, -270f);

        setFilterTouchesWhenObscured(true); // ignore taps while another app draws over the sheet
        setContentDescription(this.label);
    }

    public void setOnConfirmedListener(OnConfirmedListener l) { listener = l; }

    /** Puts the control back to its start (the request failed or timed out) so the user can try again. */
    public void reset() {
        processing = false;
        stopSpin();
        animateTo(0f);
        invalidate();
    }

    @Override
    protected void onSizeChanged(int w, int h, int oldw, int oldh) {
        super.onSizeChanged(w, h, oldw, oldh);
        maxOffset = Math.max(0f, w - thumb);
        if (offset > maxOffset) offset = maxOffset;
    }

    @Override
    protected void onDetachedFromWindow() {
        super.onDetachedFromWindow();
        stopSpin();
        if (moveAnim != null) moveAnim.cancel();
    }

    @Override
    protected void onDraw(Canvas c) {
        final float w = getWidth(), h = getHeight(), r = h / 2f;

        // track
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(track);
        rect.set(0f, 0f, w, h);
        c.drawRoundRect(rect, r, r, paint);

        // fill behind the thumb (25 % opacity)
        final float left = processing ? Math.max(0f, w - thumb) : offset;
        paint.setColor(accent);
        paint.setAlpha(64);
        rect.set(0f, 0f, processing ? w : Math.min(w, left + thumb), h);
        c.drawRoundRect(rect, r, r, paint);
        paint.setAlpha(255);

        // label, centred in the area to the right of the inset
        final float progress = maxOffset > 0f ? offset / maxOffset : 0f;
        final String text = processing ? "Processing…" : label;
        labelPaint.setColor(labelColor);
        labelPaint.setAlpha(processing ? 255 : Math.round(255f * Math.max(0f, 1f - progress * 1.3f)));
        final float tw = labelPaint.measureText(text);
        final float areaCenter = (labelInset + w) / 2f;
        final Paint.FontMetrics fm = labelPaint.getFontMetrics();
        final float baseline = h / 2f - (fm.ascent + fm.descent) / 2f;
        if (processing) {
            final float iconSize = 17f * density, gap = 6f * density;
            final float startX = areaCenter - (iconSize + gap + tw) / 2f;
            drawIcon(c, spinner, startX, h / 2f - iconSize / 2f, iconSize, labelColor, true);
            c.drawText(text, startX + iconSize + gap, baseline, labelPaint);
        } else {
            c.drawText(text, areaCenter - tw / 2f, baseline, labelPaint);
        }

        // thumb: filled circle with a ring in the accent colour
        final float cx = left + thumb / 2f, cy = h / 2f;
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(track);
        c.drawCircle(cx, cy, thumb / 2f, paint);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(ring);
        paint.setColor(accent);
        c.drawCircle(cx, cy, thumb / 2f - ring / 2f, paint);
        paint.setStyle(Paint.Style.FILL);

        final float icon = 22f * density;
        drawIcon(c, processing ? spinner : chevrons, cx - icon / 2f, cy - icon / 2f, icon, accent, processing);
    }

    private void drawIcon(Canvas c, Path p, float x, float y, float size, int color, boolean rotate) {
        iconPaint.setColor(color);
        c.save();
        c.translate(x, y);
        final float s = size / 24f;
        c.scale(s, s);
        if (rotate) c.rotate(spin, 12f, 12f);
        c.drawPath(p, iconPaint);
        c.restore();
    }

    @Override
    public boolean onTouchEvent(MotionEvent e) {
        if (processing) return false;
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN: {
                final float slack = 8f * density;
                final float x = e.getX();
                if (x < offset - slack || x > offset + thumb + slack) return false; // only the thumb is draggable
                dragging = true;
                downX = x;
                startOffset = offset;
                if (moveAnim != null) moveAnim.cancel();
                if (getParent() != null) getParent().requestDisallowInterceptTouchEvent(true);
                return true;
            }
            case MotionEvent.ACTION_MOVE: {
                if (!dragging) return false;
                offset = Math.max(0f, Math.min(maxOffset, startOffset + (e.getX() - downX)));
                invalidate();
                return true;
            }
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL: {
                if (!dragging) return false;
                dragging = false;
                if (getParent() != null) getParent().requestDisallowInterceptTouchEvent(false);
                if (e.getActionMasked() == MotionEvent.ACTION_UP && maxOffset > 0f && offset >= maxOffset * 0.85f) {
                    confirm();
                } else {
                    animateTo(0f);
                }
                return true;
            }
            default:
                return super.onTouchEvent(e);
        }
    }

    private void confirm() {
        if (processing) return;
        offset = maxOffset;
        processing = true;
        startSpin();
        invalidate();
        if (listener != null) listener.onConfirmed();
    }

    private void animateTo(float target) {
        if (moveAnim != null) moveAnim.cancel();
        moveAnim = ValueAnimator.ofFloat(offset, target);
        moveAnim.setDuration(200);
        moveAnim.addUpdateListener(a -> { offset = (Float) a.getAnimatedValue(); invalidate(); });
        moveAnim.start();
    }

    private void startSpin() {
        stopSpin();
        spinAnim = ValueAnimator.ofFloat(0f, 360f);
        spinAnim.setDuration(800);
        spinAnim.setInterpolator(new LinearInterpolator());
        spinAnim.setRepeatCount(ValueAnimator.INFINITE);
        spinAnim.addUpdateListener(a -> { spin = (Float) a.getAnimatedValue(); invalidate(); });
        spinAnim.start();
    }

    private void stopSpin() {
        if (spinAnim != null) { spinAnim.cancel(); spinAnim = null; }
    }
}
