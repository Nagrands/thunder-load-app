<p align="center">
  <img src="../assets/icons/app/app-icon-256.png" alt="Иконка Thunder" width="112" />
</p>

<h1 align="center">Thunder</h1>

<p align="center"><strong>Скачивайте видео и аудио. Управляйте очередью. Работайте с медиафайлами.</strong></p>
<p align="center">Загрузчик и набор медиаинструментов для macOS и Windows с возможностью сборки под Linux.</p>

<p align="center">
  <a href="https://nagrands.github.io/thunder-load-app/ru/download/"><strong>Скачать Thunder</strong></a> ·
  <a href="https://nagrands.github.io/thunder-load-app/ru/">Сайт</a> ·
  <a href="https://github.com/Nagrands/thunder-load-app/releases/latest">Последний релиз</a> ·
  <a href="APP.ru.md">Руководство</a>
</p>

<p align="center">
  <a href="https://github.com/Nagrands/thunder-load-app/releases/latest"><img src="https://img.shields.io/github/v/release/Nagrands/thunder-load-app?style=flat-square&color=2D9CFF&label=release" alt="Последний релиз" /></a>
  <a href="https://github.com/Nagrands/thunder-load-app/actions/workflows/ci.yml"><img src="https://github.com/Nagrands/thunder-load-app/actions/workflows/ci.yml/badge.svg" alt="Тесты CI" /></a>
  <a href="https://github.com/Nagrands/thunder-load-app/actions/workflows/release.yml"><img src="https://github.com/Nagrands/thunder-load-app/actions/workflows/release.yml/badge.svg" alt="Сборки релизов" /></a>
</p>

<p align="center">
  <a href="../README.md">English</a> · <strong>Русский</strong> · <a href="README.uk.md">Українська</a>
</p>

## Что такое Thunder?

Thunder объединяет возможности yt-dlp и FFmpeg в одном настольном приложении. Вставьте ссылку, выберите формат и управляйте загрузками без переключения между консольными утилитами. Встроенные инструменты помогут конвертировать, анализировать, проверять и архивировать локальные файлы.

## Загрузка и установка

| Платформа   | Дистрибутив                     | Обновления                                   |
| ----------- | ------------------------------- | -------------------------------------------- |
| **macOS**   | DMG · Apple silicon / Intel     | Установка нового DMG вручную                 |
| **Windows** | NSIS `.exe` · x64               | Проверка и установка обновлений в приложении |
| **Linux**   | AppImage · сборка из исходников | Ручные сборки; автоматических релизов нет    |

**[Скачать последнюю стабильную версию →](https://nagrands.github.io/thunder-load-app/ru/download/)**

Используйте официальный центр загрузки или [GitHub Releases](https://github.com/Nagrands/thunder-load-app/releases). Выберите архитектуру своего устройства. Установщик Windows требует права администратора, так как Thunder устанавливается для всех пользователей компьютера. Текущие установщики macOS и Windows не имеют цифровой подписи. Если система показывает предупреждение, обратитесь к [инструкции по установке](https://nagrands.github.io/thunder-load-app/ru/docs/installation/).

## Возможности

| Раздел             | Что можно делать                                                                                                                                                     |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Загрузчик**      | Вставлять и перетаскивать ссылки, просматривать превью, выбирать качество видео или аудио, сохранять MP3 и доступные субтитры.                                       |
| **Очередь**        | Добавлять несколько ссылок и плейлисты, исключать дубли, выполнять до двух параллельных загрузок, управлять ожидающими и активными задачами.                         |
| **История**        | Искать, фильтровать по источнику, сортировать, повторять загрузки, открывать файлы и исходные страницы, отменять поддерживаемые удаления, экспортировать CSV и JSON. |
| **Инструменты**    | Конвертировать и анализировать медиа, сравнивать хеши файлов, управлять резервными копиями и зависимостями.                                                          |
| **Персонализация** | Русский и английский интерфейс, темы, настраиваемые горячие клавиши, отслеживание буфера обмена и управление из трея Windows.                                        |
| **Веб-интерфейс**  | Управлять загрузчиком из браузера другого устройства в локальной сети. По умолчанию выключен; включайте только в доверенной сети.                                    |

### В разработке на `main`

Текущие исходники включают обновлённый загрузчик: сохраняемые профили качества, загрузку в один клик, выбор нескольких ссылок с индивидуальными параметрами, улучшенные статусы очереди и адаптивное планирование запросов метаданных. Эти возможности могут быть новее последнего опубликованного релиза.

Смотрите [текущие заметки разработки](../whats-new.md) и [опубликованные изменения](https://github.com/Nagrands/thunder-load-app/releases).

### Встроенные инструменты

| Инструмент            | Назначение                                                                            |
| --------------------- | ------------------------------------------------------------------------------------- |
| Менеджер зависимостей | Проверка, установка, обновление и переустановка yt-dlp, FFmpeg, FFprobe и Deno.       |
| Format Converter      | Конвертация локального видео или аудио через FFmpeg.                                  |
| Media Inspector       | Анализ контейнеров, кодеков, потоков, битрейта, HDR и субтитров через FFprobe.        |
| Hash Check            | Вычисление хешей и сравнение файлов.                                                  |
| Backup                | Настраиваемые профили резервного копирования, фильтры и папки назначения.             |
| WG Unlock             | Проверка и применение настроек восстановления WireGuard; работа зависит от платформы. |

## Быстрый старт

1. Установите и запустите Thunder, выберите язык и тему интерфейса.
2. Откройте **Инструменты → Менеджер зависимостей** и установите недостающие компоненты.
3. Выберите папку загрузок, затем вставьте или перетащите ссылку в **Загрузчик**.
4. Проверьте превью и качество, начните загрузку или добавьте её в очередь.
5. Откройте результат в папке загрузок или в **Истории**.

Поддержка источников и форматов зависит от актуальной версии [yt-dlp](https://github.com/yt-dlp/yt-dlp), сервиса и конкретного файла. Скачивайте только материалы, которые имеете право сохранять.

## Документация

- [Руководство по приложению](APP.ru.md) · [English application guide](APP.en.md)
- [Установка и первый запуск](https://nagrands.github.io/thunder-load-app/ru/docs/)
- [Процесс разработки](WORKFLOW.ru.md) · [Методология D.O.C.S.](DOCS.ru.md)
- [Оглавление документации](INDEX.md) · [Бренд-гайд](brand/brand-guide.md)

## Разработка

Thunder построен на **Electron 43**, JavaScript, Nunjucks и SCSS. Для разработки используются Node.js 22, pnpm 12, Jest, ESLint и electron-builder. Точные версии инструментов зафиксированы в `package.json` и `mise.toml`.

### Локальный запуск

Установите Node.js 22 и версию pnpm, указанную в `package.json`:

```bash
git clone https://github.com/Nagrands/thunder-load-app.git
cd thunder-load-app
pnpm install
pnpm run dev
```

### Основные команды

| Команда                    | Назначение                                  |
| -------------------------- | ------------------------------------------- |
| `pnpm start`               | Сборка генерируемых файлов и запуск Thunder |
| `pnpm run dev:watch`       | Режим разработки с отслеживанием изменений  |
| `pnpm run check`           | Проверка ESLint и тесты Jest                |
| `pnpm test`                | Только тесты                                |
| `pnpm run templates:build` | Генерация HTML из Nunjucks                  |
| `pnpm run css:build`       | Компиляция SCSS                             |
| `pnpm run whats-new:build` | Генерация заметок о релизе                  |
| `pnpm run build`           | Сборка для текущей платформы                |
| `pnpm run build-mac`       | Сборка macOS DMG                            |
| `pnpm run build-linux`     | Сборка Linux AppImage                       |

<details>
<summary>Структура проекта и локальные данные</summary>

| Директория                       | Содержимое                                    |
| -------------------------------- | --------------------------------------------- |
| `src/js/app/`                    | Главный процесс Electron, загрузки, IPC, окна |
| `src/js/modules/`                | Модули интерфейса и логика функций            |
| `templates/`, `src/scss/`        | Шаблоны Nunjucks и стили SCSS                 |
| `assets/`                        | Иконки и фирменные ресурсы                    |
| `scripts/`, `.github/workflows/` | Скрипты сборки и автоматизация                |
| `website/`, `docs/`              | Публичный сайт и документация                 |

Настройки, кеш превью, история и состояние очереди сохраняются в каталоге `Thunder Load`. Историческое имя оставлено для совместимости:

- macOS: `~/Library/Application Support/Thunder Load`
- Windows: `%APPDATA%/Thunder Load`
- Linux: `~/.config/Thunder Load`

Управляемые зависимости используют настроенную папку инструментов; совместимые бинарные файлы также могут обнаруживаться в `PATH`. Для Linux может потребоваться установка FFmpeg и FFprobe через системный менеджер пакетов.

</details>

## Обратная связь и участие

Нашли ошибку или есть идея? [Создайте задачу](https://github.com/Nagrands/thunder-load-app/issues/new). Укажите ОС, версию Thunder, шаги воспроизведения и при необходимости логи без личных данных. Pull request приветствуются. Перед внесением изменений ознакомьтесь с [процессом разработки](WORKFLOW.ru.md).

<p align="center">
  <strong>Thunder · NGR Software</strong><br />
  <a href="https://nagrands.github.io/thunder-load-app/ru/">Сайт</a> · <a href="https://github.com/Nagrands/thunder-load-app/releases">Релизы</a> · <a href="https://github.com/Nagrands/thunder-load-app/issues">Задачи</a>
</p>
