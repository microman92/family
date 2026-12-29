'use server';

import { randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { getCurrentUser } from '@/server/access/index.server';
import { getTelegramBotUsername } from '@/server/auth/config';
import { botReady } from './notifications';
import { botAdmin, links, digest, proofFor, sendBotMessage } from './bot';
import type { BotState } from '@/shared/lib/auth';

export async function manageBot(_previous: BotState, form: FormData): Promise<BotState> {
  const { user } = await getCurrentUser();
  const name = getTelegramBotUsername();
  const unavailable = { error: 'Не удалось подключиться к боту. Попробуйте позже.' };
  if (!botReady() || !name) return unavailable;
  const db = botAdmin();
  const operation = form.get('intent');
  if (operation === 'start') {
    const token = randomBytes(24).toString('base64url');
    const { data, error } = await db.rpc('begin_bot_link', {
      actor: user.id,
      digest: digest(token),
    });
    if (error) return unavailable;
    if (!data)
      return {
        pending: true,
        error: 'Ссылка уже создана. Повторите через 30 секунд или введите полученный код.',
      };
    return { url: 'https://t.me/' + name + '?start=link_' + token, pending: true };
  }
  if (operation === 'verify') {
    const code = String(form.get('code') ?? '').trim();
    const fail = (error: string) => ({ pending: true, error });
    if (!/^[0-9]{8}$/.test(code)) return fail('Нужны восемь цифр из сообщения бота.');
    const { data: row, error: readError } = await db
      .from(links)
      .select('token_hash')
      .eq('user_id', user.id)
      .maybeSingle();
    if (readError) return unavailable;
    if (!row?.token_hash) return { error: 'Создайте новую ссылку.' };
    const { data, error } = await db.rpc('confirm_bot_link', {
      actor: user.id,
      proof: proofFor(code, row.token_hash),
    });
    if (error) return unavailable;
    if (data === 'invalid') return fail('Неверный код. Проверьте сообщение бота.');
    if (data === 'waiting') return fail('Откройте бота и нажмите «Старт».');
    if (data === 'conflict')
      return { error: 'Этот Telegram уже подключён к другому профилю. Сначала отключите его там.' };
    if (data !== 'ok')
      return { error: 'Код истёк или закончились попытки. Создайте новую ссылку.' };
  } else if (operation === 'disconnect') {
    const { error } = await db.from(links).delete().eq('user_id', user.id);
    if (error) return unavailable;
  } else if (operation === 'enable' || operation === 'disable') {
    const { error } = await db
      .from(links)
      .update({ enabled: operation === 'enable' })
      .eq('user_id', user.id)
      .not('verified_at', 'is', null)
      .select('enabled')
      .single();
    if (error) return unavailable;
  } else if (operation === 'test') {
    const { data, error } = await db
      .from(links)
      .update({ last_test_at: new Date().toISOString() })
      .eq('user_id', user.id)
      .not('verified_at', 'is', null)
      .eq('enabled', true)
      .or('last_test_at.is.null,last_test_at.lt.' + new Date(Date.now() - 60000).toISOString())
      .select('chat_id')
      .maybeSingle();
    if (error) return unavailable;
    if (!data) return { error: 'Включите уведомления и подождите минуту между проверками.' };
    return (await sendBotMessage(
      data.chat_id,
      'Family подключён. Уведомления о покупках включены.',
    ))
      ? { message: 'Проверочное сообщение отправлено.' }
      : unavailable;
  } else return { error: 'Неизвестное действие.' };
  revalidatePath('/settings');
  revalidatePath('/invite/[token]', 'page');
  return {
    message:
      operation === 'verify'
        ? 'Telegram подключён.'
        : operation === 'disconnect'
          ? 'Telegram отключён.'
          : 'Настройки сохранены.',
  };
}
