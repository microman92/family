# Вход через Google и подключение Telegram в Family

На 30.12.2026 провайдер Google и ручная привязка включены, адреса возврата сохранены, миграция 20261229182011 применена к облачной базе, версия b737d12 опубликована. Следующий выпуск 822b897 с миграцией 20261229220536 исправил выбор получателей уведомлений о покупках. Разделы 1–3 нужны только при повторной настройке окружения. Переход к выбору аккаунта Google проверен. В базе подтверждена привязка Google к существующему Telegram-профилю с действующим членством в семье. Если в настройках уже есть статус «Подключён», повторять привязку не нужно.

## Если у вас уже есть семья

Сначала войдите тем же способом и в тот же аккаунт, в котором видите свою семью. Если вместо семьи открылась форма создания, нажмите «Сменить аккаунт» и войдите через прежний Telegram. Существующую семью создавать заново не нужно.

Откройте [настройки Family](https://family-nine-hazel.vercel.app/settings) и нажмите «Подключить Google». Выберите нужную почту и дождитесь статуса «Подключён». Только после этого проверьте «Войти через Google» в другом окне браузера. Убедитесь, что видите прежнюю семью. Если почта уже занята другим профилем, не удаляйте ни один из них. В Family нет автоматического переноса семей между аккаунтами.

## 1. Создать клиент Google

1. Откройте [Google Auth Platform](https://console.cloud.google.com/auth/overview). Вверху выберите существующий проект Family или нажмите **Select a project → New Project**, введите `Family`, нажмите **Create** и выберите созданный проект.
2. Нажмите **Get started**. В **App information** укажите `Family` и свою почту поддержки. В **Audience** выберите **External** для личных Gmail. Укажите контактный email, примите условия и нажмите **Create**. Если настройка уже выполнена, проверьте эти поля в **Branding** и **Audience**.
3. Если приложение в режиме **Testing**, откройте **Audience → Test users → Add users**, добавьте свои тестовые Gmail и нажмите **Save**.
4. В **Data Access → Add or remove scopes** выберите только `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`. Нажмите **Update → Save**. Доступ к письмам не нужен.
5. Откройте [Clients](https://console.cloud.google.com/auth/clients) → **Create client**. Тип **Web application**, имя `Family Web`. В **Authorized JavaScript origins** добавьте по одному адресу через **Add URI**.

   ```text
   https://family-nine-hazel.vercel.app
   http://127.0.0.1:3000
   http://localhost:3000
   ```

6. В **Authorized redirect URIs → Add URI** вставьте адрес Supabase `https://lhxtbagnjdpcutheague.supabase.co/auth/v1/callback`. Нажмите **Create**. Скопируйте **Client ID** и **Client secret** в менеджер паролей. Секрет нужно сохранить сразу.
7. Если появится `redirect_uri_mismatch`, сравните URI из шага 6 с **Callback URL** в настройках Google в Supabase. Они должны полностью совпадать. [Инструкция Supabase](https://supabase.com/docs/guides/auth/social-sign-in/auth-google).

## 2. Разрешить вход и привязку в Supabase

1. В проекте [family → Authentication → Sign In / Providers](https://supabase.com/dashboard/project/lhxtbagnjdpcutheague/auth/providers) откройте **Google**. Включите **Enable Sign in with Google**, вставьте **Client ID** и **Client secret** из Google, нажмите **Save**. В код и переменные Vercel ключи Google добавлять не нужно.
2. Там же в настройках регистрации пользователей включите **Allow manual linking** и сохраните. Это даёт вошедшему пользователю возможность [добавить Google к текущему профилю](https://supabase.com/docs/guides/auth/auth-identity-linking).
3. Откройте [Authentication → URL Configuration](https://supabase.com/dashboard/project/lhxtbagnjdpcutheague/auth/url-configuration). Проверьте **Site URL** `https://family-nine-hazel.vercel.app`. В **Redirect URLs → Add URL** добавьте недостающие строки по одной, сохраните изменения. Существующие адреса для восстановления пароля и регистрации сохраните.

   ```text
   https://family-nine-hazel.vercel.app/auth/callback
   https://family-nine-hazel.vercel.app/auth/callback?next=/settings
   http://127.0.0.1:3000/auth/callback
   http://127.0.0.1:3000/auth/callback?next=/settings
   http://localhost:3000/auth/callback
   http://localhost:3000/auth/callback?next=/settings
   ```

4. Для локальной проверки запустите `npm run dev` в папке Family и откройте [вход](http://127.0.0.1:3000/login). Используйте один адрес браузера до завершения входа. По умолчанию существующий файл `.env` подключает сайт к облачной базе. Для изолированной проверки используйте локальный Supabase и отдельный `.env.local`.

## 3. Обновить базу и сайт при выпуске

1. Для рабочей базы используйте один способ применения миграций. Если запускаете вручную, откройте [SQL Editor](https://supabase.com/dashboard/project/lhxtbagnjdpcutheague/sql/new) проекта **family**. Сначала выполните `select to_regclass('public.telegram_notification_links');`. При наличии таблицы не выполняйте миграцию повторно. Если предыдущие миграции проекта уже применены и результат пуст, вставьте целиком файл [20261229182011_telegram_notification_links.sql](../supabase/migrations/20261229182011_telegram_notification_links.sql) между `begin;` и `commit;`. Нажмите **Run**. Если проект ведёт историю миграций через CLI, примените эту миграцию штатным процессом вместо SQL Editor.
2. В [Vercel](https://vercel.com/dashboard) выберите проект с доменом `family-nine-hazel.vercel.app`. В **Settings → Environment Variables** проверьте среду **Production**. Значения уже есть в локальном `.env`. Публичные переменные — `NEXT_PUBLIC_APP_URL` (адрес сайта с https), `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. Серверные — `SUPABASE_SECRET_KEY`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`. Для старого входа сохраните `TELEGRAM_OIDC_CLIENT_ID` и `TELEGRAM_OIDC_CLIENT_SECRET`. Если ключи базы отсутствуют, откройте [Supabase → Settings → API Keys](https://supabase.com/dashboard/project/lhxtbagnjdpcutheague/settings/api-keys) и скопируйте соответствующие **Publishable key** и **Secret key**. Секреты храните только на сервере. [Настройки Vercel](https://vercel.com/docs/environment-variables/managing-environment-variables).
3. Опубликуйте версию с этим кодом через подключённый репозиторий проекта. В **Deployments** проверьте, что нужный коммит в **Production** имеет статус **Ready** и домен `family-nine-hazel.vercel.app`. Повторная сборка старого коммита новый код не добавит.

## 4. Подключить бота

1. У текущего бота уже настроен [webhook](https://core.telegram.org/bots/api#setwebhook) на `https://family-nine-hazel.vercel.app/api/telegram/webhook`. Если адрес, бот и секрет прежние, повторная регистрация не нужна. Изменения на localhost не обновляют публичный обработчик.
2. В Family откройте **Настройки → Telegram → Подключить Telegram → Открыть бота в Telegram**. Нажмите **Старт**. Вернитесь на ту же страницу, введите восемь цифр и нажмите **Подтвердить код**. У ссылки срок 10 минут и пять попыток. Для приглашения используйте тот же чат, в котором оно получено. Вступление в семью подтверждается отдельно.
3. Нажмите **Включить уведомления → Отправить проверку**. Проверка доступна раз в минуту. Бот сообщает взрослым участникам о добавлении новой общей покупки другим участником без названия и цены. Для отключения выберите **Выключить уведомления**. **Отключить Telegram** или команда `/stop` удаляет привязку к боту. Прежний способ входа Telegram сохраняется.

### Если нужен отдельный тестовый бот

1. Откройте [@BotFather](https://t.me/BotFather), отправьте `/newbot`, укажите название и свободное имя с окончанием `bot`. Сохраните имя без @ в `TELEGRAM_BOT_USERNAME`, выданный токен в `TELEGRAM_BOT_TOKEN`.
2. В терминале выполните `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Запишите результат в `TELEGRAM_WEBHOOK_SECRET`. Перенесите все три значения в `.env.local` и переменные отдельного тестового сайта с HTTPS. Укажите его адрес в `NEXT_PUBLIC_APP_URL`. Сайт и локальный клиент должны работать с одной тестовой базой.
3. После публикации тестовой версии запустите `npm run telegram:configure-webhook` из папки Family. Команда читает `.env.local` и заменяет адрес для указанного в нём бота. Убедитесь, что выбран тестовый бот. [Как устроены ссылки Telegram](https://core.telegram.org/bots/features#deep-linking).
