export function attachPager(stage, { active, position, preview, highlight, select }) {
  let gesture;
  let settleTimer;

  function clear() {
    clearTimeout(settleTimer);
    if (!gesture) return;
    gesture.screen.style.transform = '';
    gesture.screen.classList.remove('kl-screen-settle');
    gesture.neighbor?.remove();
    gesture = null;
  }

  function draw(offset) {
    gesture.screen.style.transform = `translateX(${offset}px)`;
    if (gesture.neighbor) {
      gesture.neighbor.style.transform = `translateX(${offset + gesture.direction * gesture.width}px)`;
    }
  }

  stage.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' || event.isPrimary === false || gesture) return;
    const index = position();
    const rect = stage.getBoundingClientRect();
    if (index < 0 || event.clientX < rect.left + 24 || event.clientX > rect.right - 24) return;
    if (event.target.closest?.('input, textarea, select, [contenteditable], .kl-log')) return;
    gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp,
      screen: active(), index, width: rect.width, direction: 0, offset: 0 };
  });

  stage.addEventListener('pointermove', (event) => {
    if (!gesture || gesture.id !== event.pointerId || gesture.settling) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (!gesture.horizontal) {
      if (Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx)) return clear();
      if (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(dy) * 1.2) return;
      gesture.horizontal = true;
      stage.setPointerCapture?.(event.pointerId);
    }
    const direction = dx < 0 ? 1 : -1;
    if (direction !== gesture.direction) {
      gesture.neighbor?.remove();
      gesture.direction = direction;
      gesture.neighbor = preview(gesture.index + direction);
      if (gesture.neighbor) stage.appendChild(gesture.neighbor);
    }
    gesture.offset = gesture.neighbor
      ? Math.sign(dx) * Math.min(Math.abs(dx), gesture.width)
      : dx / (4 + Math.abs(dx) / 80);
    draw(gesture.offset);
    highlight(gesture.neighbor && Math.abs(gesture.offset) >= gesture.width / 2
      ? gesture.index + gesture.direction : gesture.index);
  });

  function settle(target) {
    gesture.settling = true;
    gesture.screen.classList.add('kl-screen-settle');
    gesture.neighbor?.classList.add('kl-screen-settle');
    draw(target == null ? 0 : -gesture.direction * gesture.width);
    highlight(target ?? position());
    const finalize = () => {
      clear();
      if (target != null) select(target);
    };
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) finalize();
    else settleTimer = setTimeout(finalize, 185);
  }

  function finish(event, accept) {
    if (!gesture || gesture.id !== event.pointerId || gesture.settling) return;
    if (!gesture.horizontal) return clear();
    const distance = Math.abs(gesture.offset);
    const threshold = Math.min(gesture.width * 0.26, 96);
    const fling = distance >= 36 && distance / Math.max(1, event.timeStamp - gesture.time) > 0.55;
    const commit = accept && gesture.neighbor && (distance >= threshold || fling);
    settle(commit ? gesture.index + gesture.direction : null);
  }

  /* 点底栏直接换页，不做「旧页滑出 + 预览页滑入再换成真页」那套：
     一次切换里页面要重建、要重新取数，滑完再整体替换，看起来就是抽一下。
     横滑手势仍走预览（拖拽时用户预期有位移），点按则一步到位。 */
  function animateTo(target) {
    const index = position();
    if (index === target) return;
    clear();
    select(target);
  }

  stage.addEventListener('pointerup', (event) => finish(event, true));
  stage.addEventListener('pointercancel', (event) => finish(event, false));
  stage.addEventListener('lostpointercapture', (event) => {
    if (event.target === stage) finish(event, false);
  });
  stage.addEventListener('click', (event) => {
    if (!gesture?.horizontal || !event.detail) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  return { clear, animateTo };
}
