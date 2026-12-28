<p align="center">
  <img src="../assets/icons/app/app-icon-256.png" alt="Іконка Thunder" width="112" />
</p>

<h1 align="center">Thunder</h1>

<p align="center"><strong>Завантажуйте відео й аудіо. Керуйте чергою. Працюйте з медіафайлами.</strong></p>
<p align="center">Завантажувач і набір медіаінструментів для macOS та Windows із можливістю збирання під Linux.</p>

<p align="center">
  <a href="https://nagrands.github.io/thunder-load-app/en/download/"><strong>Завантажити Thunder</strong></a> ·
  <a href="https://nagrands.github.io/thunder-load-app/en/">Сайт</a> ·
  <a href="https://github.com/Nagrands/thunder-load-app/releases/latest">Останній реліз</a> ·
  <a href="APP.en.md">Посібник (EN)</a>
</p>

<p align="center">
  <a href="https://github.com/Nagrands/thunder-load-app/releases/latest"><img src="https://img.shields.io/github/v/release/Nagrands/thunder-load-app?style=flat-square&color=2D9CFF&label=release" alt="Останній реліз" /></a>
  <a href="https://github.com/Nagrands/thunder-load-app/actions/workflows/ci.yml"><img src="https://github.com/Nagrands/thunder-load-app/actions/workflows/ci.yml/badge.svg" alt="Тести CI" /></a>
  <a href="https://github.com/Nagrands/thunder-load-app/actions/workflows/release.yml"><img src="https://github.com/Nagrands/thunder-load-app/actions/workflows/release.yml/badge.svg" alt="Збірки релізів" /></a>
</p>

<p align="center">
  <a href="../README.md">English</a> · <a href="README.ru.md">Русский</a> · <strong>Українська</strong>
</p>

## Що таке Thunder?

Thunder об'єднує можливості yt-dlp і FFmpeg в одному настільному застосунку. Вставте посилання, виберіть формат і керуйте завантаженнями без перемикання між консольними утилітами. Вбудовані інструменти допоможуть конвертувати, аналізувати, перевіряти й архівувати локальні файли.

## Завантаження та встановлення

| Платформа   | Дистрибутив                          | Оновлення                                       |
| ----------- | ------------------------------------ | ----------------------------------------------- |
| **macOS**   | DMG · Apple silicon / Intel          | Встановлення нового DMG вручну                  |
| **Windows** | NSIS `.exe` · x64                    | Перевірка та встановлення оновлень у застосунку |
| **Linux**   | AppImage · збирання з вихідного коду | Ручні збірки; автоматичних релізів немає        |

**[Завантажити останню стабільну версію →](https://nagrands.github.io/thunder-load-app/en/download/)**

Скористайтеся офіційним центром завантаження або [GitHub Releases](https://github.com/Nagrands/thunder-load-app/releases). Виберіть архітектуру свого пристрою. Інсталятор Windows потребує прав адміністратора, оскільки Thunder встановлюється для всіх користувачів комп'ютера. Поточні інсталятори macOS та Windows не мають цифрового підпису. Якщо система показує попередження, зверніться до [інструкції зі встановлення (EN)](https://nagrands.github.io/thunder-load-app/en/docs/installation/).

## Можливості

| Розділ             | Що можна робити                                                                                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Завантажувач**   | Вставляти й перетягувати посилання, переглядати прев'ю, вибирати якість відео чи аудіо, зберігати MP3 і доступні субтитри.                                               |
| **Черга**          | Додавати кілька посилань і плейлісти, уникати дублікатів, виконувати до двох паралельних завантажень, керувати активними й відкладеними завданнями.                      |
| **Історія**        | Шукати, фільтрувати за джерелом, сортувати, повторювати завантаження, відкривати файли та вихідні сторінки, скасовувати підтримувані видалення, експортувати CSV і JSON. |
| **Інструменти**    | Конвертувати й аналізувати медіа, порівнювати хеші файлів, керувати резервними копіями та залежностями.                                                                  |
| **Персоналізація** | Російський та англійський інтерфейс, теми, налаштовувані клавіатурні скорочення, стеження за буфером обміну й керування з трея Windows.                                  |
| **Вебінтерфейс**   | Керувати завантажувачем із браузера іншого пристрою в локальній мережі. Вимкнений за замовчуванням; вмикайте лише в довіреній мережі.                                    |

### У розробці на `main`

Поточний вихідний код містить оновлений завантажувач: збережені профілі якості, завантаження в один клік, вибір кількох посилань з індивідуальними параметрами, покращені стани черги та адаптивне планування запитів метаданих. Ці можливості можуть бути новішими за останній опублікований реліз.

Дивіться [поточні нотатки розробки (EN)](../whats-new.en.md) та [опубліковані зміни](https://github.com/Nagrands/thunder-load-app/releases).

### Вбудовані інструменти

| Інструмент         | Призначення                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------ |
| Dependency Manager | Перевірка, встановлення, оновлення й перевстановлення yt-dlp, FFmpeg, FFprobe та Deno.     |
| Format Converter   | Конвертація локального відео чи аудіо через FFmpeg.                                        |
| Media Inspector    | Аналіз контейнерів, кодеків, потоків, бітрейту, HDR і субтитрів через FFprobe.             |
| Hash Check         | Обчислення хешів і порівняння файлів.                                                      |
| Backup             | Налаштовувані профілі резервного копіювання, фільтри й теки призначення.                   |
| WG Unlock          | Перевірка й застосування налаштувань відновлення WireGuard; робота залежить від платформи. |

## Швидкий старт

1. Встановіть і запустіть Thunder, виберіть мову й тему інтерфейсу.
2. Відкрийте **Tools → Dependency Manager** та встановіть відсутні компоненти.
3. Виберіть теку завантажень, потім вставте або перетягніть посилання в **Downloader**.
4. Перевірте прев'ю та якість, почніть завантаження або додайте його до черги.
5. Відкрийте результат у теці завантажень або в **History**.

Підтримка джерел і форматів залежить від актуальної версії [yt-dlp](https://github.com/yt-dlp/yt-dlp), сервісу та конкретного файлу. Завантажуйте лише матеріали, які маєте право зберігати.

## Документація

- [Посібник із застосунку (EN)](APP.en.md) · [Посібник (RU)](APP.ru.md)
- [Встановлення та перший запуск (EN)](https://nagrands.github.io/thunder-load-app/en/docs/)
- [Процес розробки (EN)](WORKFLOW.en.md) · [Методологія D.O.C.S. (EN)](DOCS.en.md)
- [Покажчик документації](INDEX.md) · [Бренд-гайд (EN)](brand/brand-guide.md)

## Розробка

Thunder побудований на **Electron 43**, JavaScript, Nunjucks і SCSS. Для розробки використовуються Node.js 22, pnpm 12, Jest, ESLint та electron-builder. Точні версії інструментів зафіксовано в `package.json` і `mise.toml`.

### Локальний запуск

Встановіть Node.js 22 і версію pnpm, вказану в `package.json`:

```bash
git clone https://github.com/Nagrands/thunder-load-app.git
cd thunder-load-app
pnpm install
pnpm run dev
```

### Основні команди

| Команда                    | Призначення                                  |
| -------------------------- | -------------------------------------------- |
| `pnpm start`               | Збирання генерованих файлів і запуск Thunder |
| `pnpm run dev:watch`       | Режим розробки з відстеженням змін           |
| `pnpm run check`           | Перевірка ESLint і тести Jest                |
| `pnpm test`                | Лише тести                                   |
| `pnpm run templates:build` | Генерація HTML із Nunjucks                   |
| `pnpm run css:build`       | Компіляція SCSS                              |
| `pnpm run whats-new:build` | Генерація нотаток про реліз                  |
| `pnpm run build`           | Збирання для поточної платформи              |
| `pnpm run build-mac`       | Збирання macOS DMG                           |
| `pnpm run build-linux`     | Збирання Linux AppImage                      |

<details>
<summary>Структура проєкту й локальні дані</summary>

| Директорія                       | Вміст                                              |
| -------------------------------- | -------------------------------------------------- |
| `src/js/app/`                    | Головний процес Electron, завантаження, IPC, вікна |
| `src/js/modules/`                | Модулі інтерфейсу та логіка функцій                |
| `templates/`, `src/scss/`        | Шаблони Nunjucks і стилі SCSS                      |
| `assets/`                        | Іконки й фірмові ресурси                           |
| `scripts/`, `.github/workflows/` | Скрипти збирання й автоматизація                   |
| `website/`, `docs/`              | Публічний сайт і документація                      |

Налаштування, кеш прев'ю, історія та стан черги зберігаються в каталозі `Thunder Load`. Історичну назву залишено для сумісності:

- macOS: `~/Library/Application Support/Thunder Load`
- Windows: `%APPDATA%/Thunder Load`
- Linux: `~/.config/Thunder Load`

Керовані залежності використовують налаштовану теку інструментів; сумісні бінарні файли також можуть виявлятися в `PATH`. У Linux може знадобитися встановлення FFmpeg і FFprobe через системний менеджер пакунків.

</details>

## Зворотний зв'язок та участь

Знайшли помилку чи маєте ідею? [Створіть завдання](https://github.com/Nagrands/thunder-load-app/issues/new). Вкажіть ОС, версію Thunder, кроки відтворення та за потреби журнали без особистих даних. Pull request вітаються. Перед внесенням змін ознайомтеся з [процесом розробки (EN)](WORKFLOW.en.md).

<p align="center">
  <strong>Thunder · NGR Software</strong><br />
  <a href="https://nagrands.github.io/thunder-load-app/en/">Сайт</a> · <a href="https://github.com/Nagrands/thunder-load-app/releases">Релізи</a> · <a href="https://github.com/Nagrands/thunder-load-app/issues">Завдання</a>
</p>
