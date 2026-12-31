import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { OrderChatPanel } from '../src/components/shared/OrderChatPanel';

const props = {
  orderCode: 'ASG-DEMO-001',
  senderRole: 'client' as const,
  senderName: 'Khách thử',
};

test('private chat exposes no message composer without access', () => {
  const html = renderToStaticMarkup(createElement(OrderChatPanel, { ...props, privateAccess: false }));
  assert.match(html, /cấp quyền cho tài khoản này/);
  assert.doesNotMatch(html, /<form\b|<input\b/);
});

test('authorized chat preserves a composer with an accessible name', () => {
  const html = renderToStaticMarkup(createElement(OrderChatPanel, { ...props, privateAccess: true, canSend: true }));
  assert.match(html, /<input\b[^>]*aria-label="Tin nhắn"/);
  assert.match(html, /<section\b[^>]*aria-labelledby="order-chat-heading"/);
  assert.match(html, /<h3\b[^>]*id="order-chat-heading"/);
});

test('guest chat keeps the conversation visible and offers sign-in instead of a composer', () => {
  const html = renderToStaticMarkup(createElement(OrderChatPanel, {
    ...props, canSend: false, onSignIn: () => {},
  }));
  assert.match(html, /Trao đổi trực tiếp theo đơn/);
  assert.match(html, /Đăng nhập để gửi tin nhắn/);
  assert.doesNotMatch(html, /<form\b|<input\b/);
});

test('chat describes the 48 hour display window without promising deletion', () => {
  const html = renderToStaticMarkup(createElement(OrderChatPanel, { ...props, canSend: true }));
  assert.match(html, /Hiển thị tin nhắn trong 48 giờ/);
  assert.doesNotMatch(html, /lưu 48h/);
});
