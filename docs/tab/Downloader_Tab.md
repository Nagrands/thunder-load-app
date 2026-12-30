# Как устроен загрузчик

[Руководство пользователя](https://nagrands.github.io/thunder-load-app/ru/docs/downloader/) описывает работу с загрузками. Ниже указаны пути относительно `src/js/`.

## От ссылки до файла

1. Вкладку создаёт `modules/app/registerTabs.js`. Разметку формируют шаблоны из `templates/` и `modules/views/downloaderView.js`. Обработку ввода ищите в `modules/urlInputHandler.js`.
2. Очередь запросов и кеш сведений о видео находятся в `app/download/metadataQueue.js` и `metadataCache.js`. За воспроизведение отвечает `modules/downloaderLivePreview.js`. Качество просмотра и формат скачивания выбираются отдельно.
3. Для одной ссылки проверьте `modules/downloadQualityModal.js`, для списка и плейлиста — `modules/features/batchReview/`. Выбор доступных потоков выполняет `app/download/formatSelector.js`.
4. При наличии `window.electron.mainQueue` интерфейс работает через `modules/features/queue/mainClient.js`. Основной процесс создаёт очередь в `app/download/runtime.js`. Состояние заданий и повторные попытки ведёт `mainQueue.js`. Локальную ветку интерфейса проверяйте отдельно в `modules/downloadManager.js`.
5. В `app/download/` планировщик `planner.js` учитывает нагрузку и заданные пределы. Этапы загрузки связывает `pipeline.js`. Передачу данных, обработку и восстановление ищите в `transfer.js`, `postProcessing.js` и `recovery.js`.
6. Карточки очереди находятся в `modules/features/queue/`, история завершённых загрузок — в `modules/features/history/`.

## Что проверить

- Вставьте одну ссылку и список. Измените качество одного элемента и общий профиль. Проверьте сохранение индивидуального выбора.
- Смените качество просмотра, затем проверьте формат скачивания.
- Проверьте повторное добавление, отмену, временную ошибку сети и восстановление очереди после перезапуска.
- Откройте скачанный файл из истории. На тестовой копии проверьте удаление записи отдельно от удаления файла.

[Команды проверки](../WORKFLOW.ru.md) · [Замеры производительности](../DOWNLOADER_PERFORMANCE.ru.md)
