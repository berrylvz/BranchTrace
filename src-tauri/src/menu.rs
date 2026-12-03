use tauri::menu::{
    AboutMetadata, Menu, MenuBuilder, MenuItem, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder,
};
use tauri::{AppHandle, Manager, Wry};

pub struct MenuState {
    pub undo_item: MenuItem<Wry>,
    pub redo_item: MenuItem<Wry>,
    pub sidebar_item: MenuItem<Wry>,
}

impl MenuState {
    pub fn sync(&self, undo_label: Option<&str>, redo_label: Option<&str>, sidebar_visible: bool) {
        let undo_text = match undo_label {
            Some(label) if !label.trim().is_empty() => format!("Undo {label}"),
            _ => "Undo".to_string(),
        };
        let redo_text = match redo_label {
            Some(label) if !label.trim().is_empty() => format!("Redo {label}"),
            _ => "Redo".to_string(),
        };
        let sidebar_text = if sidebar_visible {
            "Hide Sidebar"
        } else {
            "Show Sidebar"
        };
        let _ = self.undo_item.set_text(undo_text);
        let _ = self.redo_item.set_text(redo_text);
        let _ = self.sidebar_item.set_text(sidebar_text);
    }
}

pub fn build_app_menu(app: &AppHandle<Wry>) -> tauri::Result<(Menu<Wry>, MenuState)> {
    let about_meta = AboutMetadata {
        name: Some("BranchTrace".to_string()),
        version: Some(app.package_info().version.to_string()),
        comments: Some("Track progress, not just completion.".to_string()),
        ..Default::default()
    };

    let settings_item = MenuItemBuilder::with_id("menu:settings", "Settings…")
        .accelerator("CmdOrCtrl+,")
        .build(app)?;
    let check_updates_item =
        MenuItemBuilder::with_id("menu:check-updates", "Check for Updates…").build(app)?;

    let new_project_item = MenuItemBuilder::with_id("menu:new-project", "New Project")
        .accelerator("CmdOrCtrl+N")
        .build(app)?;
    let new_reminder_item = MenuItemBuilder::with_id("menu:new-reminder", "New Reminder")
        .accelerator("CmdOrCtrl+Shift+N")
        .build(app)?;
    let export_backup_item =
        MenuItemBuilder::with_id("menu:export-backup", "Export JSON Backup…").build(app)?;
    let open_data_folder_item =
        MenuItemBuilder::with_id("menu:open-data-folder", "Open Data Folder").build(app)?;

    let undo_item = MenuItemBuilder::with_id("menu:undo", "Undo")
        .accelerator("CmdOrCtrl+Z")
        .build(app)?;
    let redo_item = MenuItemBuilder::with_id("menu:redo", "Redo")
        .accelerator("CmdOrCtrl+Shift+Z")
        .build(app)?;
    let find_item = MenuItemBuilder::with_id("menu:find", "Find Projects…")
        .accelerator("CmdOrCtrl+F")
        .build(app)?;

    let view_projects_item = MenuItemBuilder::with_id("menu:view-project", "Projects")
        .accelerator("CmdOrCtrl+1")
        .build(app)?;
    let view_today_item = MenuItemBuilder::with_id("menu:view-today", "Today")
        .accelerator("CmdOrCtrl+2")
        .build(app)?;
    let view_calendar_item = MenuItemBuilder::with_id("menu:view-calendar", "Calendar")
        .accelerator("CmdOrCtrl+3")
        .build(app)?;
    let view_archived_item =
        MenuItemBuilder::with_id("menu:view-archived", "Archived Projects").build(app)?;
    let view_trash_item = MenuItemBuilder::with_id("menu:view-trash", "Trash")
        .accelerator("CmdOrCtrl+4")
        .build(app)?;
    let sidebar_item = MenuItemBuilder::with_id("menu:toggle-sidebar", "Hide Sidebar")
        .accelerator("CmdOrCtrl+Alt+S")
        .build(app)?;
    let inspector_item = MenuItemBuilder::with_id("menu:toggle-inspector", "Close Inspector")
        .accelerator("CmdOrCtrl+Alt+I")
        .build(app)?;
    let expand_all_item =
        MenuItemBuilder::with_id("menu:expand-all", "Expand All Projects").build(app)?;
    let collapse_all_item =
        MenuItemBuilder::with_id("menu:collapse-all", "Collapse All Projects").build(app)?;
    let zoom_reset_item = MenuItemBuilder::with_id("menu:zoom-reset", "Actual Size")
        .accelerator("CmdOrCtrl+0")
        .build(app)?;
    let zoom_in_item = MenuItemBuilder::with_id("menu:zoom-in", "Zoom In")
        .accelerator("CmdOrCtrl+=")
        .build(app)?;
    let zoom_out_item = MenuItemBuilder::with_id("menu:zoom-out", "Zoom Out")
        .accelerator("CmdOrCtrl+-")
        .build(app)?;

    let shortcuts_item = MenuItemBuilder::with_id("menu:shortcuts", "Keyboard Shortcuts")
        .accelerator("CmdOrCtrl+/")
        .build(app)?;

    let mut file_builder = SubmenuBuilder::new(app, "File")
        .item(&new_project_item)
        .item(&new_reminder_item)
        .separator()
        .item(&export_backup_item)
        .item(&open_data_folder_item);

    #[cfg(not(target_os = "macos"))]
    {
        file_builder = file_builder.separator().item(&settings_item);
    }

    file_builder = file_builder
        .separator()
        .item(&PredefinedMenuItem::close_window(
            app,
            Some("Close Window"),
        )?);

    #[cfg(not(target_os = "macos"))]
    {
        file_builder = file_builder.item(&PredefinedMenuItem::quit(app, Some("Quit"))?);
    }

    let file_menu = file_builder.build()?;

    let edit_menu = SubmenuBuilder::new(app, "Edit")
        .item(&undo_item)
        .item(&redo_item)
        .separator()
        .item(&PredefinedMenuItem::cut(app, None)?)
        .item(&PredefinedMenuItem::copy(app, None)?)
        .item(&PredefinedMenuItem::paste(app, None)?)
        .item(&PredefinedMenuItem::select_all(app, None)?)
        .separator()
        .item(&find_item)
        .build()?;

    let view_menu = SubmenuBuilder::new(app, "View")
        .item(&view_projects_item)
        .item(&view_today_item)
        .item(&view_calendar_item)
        .separator()
        .item(&view_archived_item)
        .item(&view_trash_item)
        .separator()
        .item(&sidebar_item)
        .item(&inspector_item)
        .separator()
        .item(&expand_all_item)
        .item(&collapse_all_item)
        .separator()
        .item(&zoom_reset_item)
        .item(&zoom_in_item)
        .item(&zoom_out_item)
        .separator()
        .item(&PredefinedMenuItem::fullscreen(app, None)?)
        .build()?;

    #[allow(unused_mut)]
    let mut window_builder = SubmenuBuilder::new(app, "Window")
        .item(&PredefinedMenuItem::minimize(app, None)?)
        .item(&PredefinedMenuItem::maximize(app, Some("Zoom"))?);

    #[cfg(target_os = "macos")]
    {
        window_builder = window_builder
            .separator()
            .item(&PredefinedMenuItem::bring_all_to_front(app, None)?);
    }

    let window_menu = window_builder.build()?;

    let mut help_builder = SubmenuBuilder::new(app, "Help").item(&shortcuts_item);

    #[cfg(not(target_os = "macos"))]
    {
        help_builder =
            help_builder
                .separator()
                .item(&check_updates_item)
                .item(&PredefinedMenuItem::about(
                    app,
                    Some("About BranchTrace"),
                    Some(about_meta.clone()),
                )?);
    }

    let help_menu = help_builder.build()?;

    #[allow(unused_mut)]
    let mut menu_builder = MenuBuilder::new(app);

    #[cfg(target_os = "macos")]
    {
        let app_menu = SubmenuBuilder::new(app, "BranchTrace")
            .item(&PredefinedMenuItem::about(
                app,
                Some("About BranchTrace"),
                Some(about_meta),
            )?)
            .separator()
            .item(&settings_item)
            .item(&check_updates_item)
            .separator()
            .item(&PredefinedMenuItem::services(app, None)?)
            .separator()
            .item(&PredefinedMenuItem::hide(app, Some("Hide BranchTrace"))?)
            .item(&PredefinedMenuItem::hide_others(app, None)?)
            .item(&PredefinedMenuItem::show_all(app, None)?)
            .separator()
            .item(&PredefinedMenuItem::quit(app, Some("Quit BranchTrace"))?)
            .build()?;
        menu_builder = menu_builder.item(&app_menu);
    }

    let menu = menu_builder
        .item(&file_menu)
        .item(&edit_menu)
        .item(&view_menu)
        .item(&window_menu)
        .item(&help_menu)
        .build()?;

    Ok((
        menu,
        MenuState {
            undo_item,
            redo_item,
            sidebar_item,
        },
    ))
}

pub fn focus_main_window(app: &AppHandle<Wry>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}
