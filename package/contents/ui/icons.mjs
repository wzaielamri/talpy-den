// One icon per meaning, the same in every front end. This table is the
// reference: Plasma (Breeze names; a name ending in .svg is one of this
// package's icons/), VS Code (the view's own line icons, webview/util/icons.tsx,
// drawn after the codicon of that meaning; null: VS Code has no such button)
// and GNOME (Adwaita symbolic names; null: GNOME has no such thing). Code asks
// for a meaning (Icons.plasma.cancel in QML, I.cancel in the webview,
// Icons.gnome.cancel in GJS), never for an icon by its name.
//
// The rule: icons are plain, in the theme's text color, but for those whose
// color says something (TONES: cancel and delete red, done green, a star
// yellow…), colored by the code in the theme's colors. Breeze colors some
// names by itself (edit-delete, list-remove: red; checkmark: green, as an
// emblem; view-calendar-week: green at 16 px), so none of those stand here:
// tests/test_icons.py checks every Plasma name at the sizes it's drawn.
// Cancel is the ×, and the trash can is only Delete… (to the Trash).
//
// ES2017, no `?.` or `??`: QML (Qt V4), GJS and browsers import it as it is.

const TABLE = {
    //               Plasma (Breeze)                   VS Code       GNOME (Adwaita)
    // ---- what you do to something
    cancel:          ['window-close',                  'close',      'window-close-symbolic'],            // a queued task, a picture, dictation, a question; Revoke a permission
    close:           ['window-close',                  'close',      'window-close-symbolic'],            // a summary, a window's part
    hide:            ['view-hidden',                   'eyeClosed',  'view-conceal-symbolic'],            // a chat, plan, memory, project, SSH host, a suggested reply: listed no more, nothing deleted
    showHidden:      ['view-visible',                  'eye',        'view-reveal-symbolic'],
    delete:          ['user-trash',                    'trash',      'user-trash-symbolic'],              // Delete… to the Trash (a chat, plan, memory, an account's folder)
    erase:           ['draw-eraser',                   null,         'edit-clear-all-symbolic'],          // deleted for good: a dictation model, saved history
    startNow:        ['media-playback-start',          'play',       'media-playback-start-symbolic'],    // a queued task, a plan carried out, a sound tried
    stop:            ['media-playback-stop',           'stop',       'media-playback-stop-symbolic'],
    interrupt:       ['media-playback-pause',          null,         'media-playback-pause-symbolic'],
    stopTurn:        ['media-playback-stop',           'stop',       'media-playback-stop-symbolic'],     // Talpy Chat's Stop: what Claude does now (Esc in its terminal), the chat stays
    goOnAt:          ['clock',                         'clock',      'alarm-symbolic'],                   // go on once the limit resets; pressed: it goes on then
    later:           ['clock',                         'clock',      'alarm-symbolic'],                   // send when this turn ends
    keepGoing:       ['media-playlist-repeat',         'repeat',     'media-playlist-repeat-symbolic'],
    star:            ['non-starred-symbolic',          'star',       'non-starred-symbolic'],
    starred:         ['starred-symbolic',              'starFull',   'starred-symbolic'],
    makeDefault:     ['starred-symbolic',              'starFull',   'starred-symbolic'],                 // an account's Make Default (plain: not a starred chat's yellow)
    bookmark:        ['bookmarks',                     'bookmark',   'bookmark-new-symbolic'],            // Talpy Chat: bookmark a message (its hover bar, an outline)
    bookmarked:      ['bookmarks-bookmarked',          'bookmarkFull', 'user-bookmarks-symbolic'],        // a bookmarked message, the chat's Bookmarks and their count
    share:           ['document-share',                'share',      'emblem-shared-symbolic'],           // share or continue on another account
    continueOn:      ['mail-forward',                  'move',       'system-switch-user-symbolic'],      // continue on the account with room left (Plasma: an arrow, as VS Code's)
    moveTo:          ['go-next',                       'move',       'go-next-symbolic'],                 // keep only on, move a chat to Claude Code
    moveToProject:   ['document-export',               'export',     'folder-drag-accept-symbolic'],      // a plan into a project's own plans folder
    moveBack:        ['document-import',               'import',     'document-revert-symbolic'],         // a plan of a project's folder back to its account
    edit:            ['document-edit',                 'edit',       'document-edit-symbolic'],
    send:            ['document-send',                 'send',       'document-send-symbolic'],
    copy:            ['edit-copy',                     null,         'edit-copy-symbolic'],
    save:            ['document-save',                 null,         'document-save-symbolic'],
    undo:            ['edit-undo',                     'undo',       'edit-undo-symbolic'],
    refresh:         ['view-refresh',                  'refresh',    'view-refresh-symbolic'],
    openWindow:      ['window',                        'window',     'window-new-symbolic'],              // its window, terminal or tab; reopen a recent chat
    openPane:        ['talpy-chat-symbolic.svg',       'talpyChat',  'chat-bubbles-symbolic'],            // Talpy Chat: Talpa with a speech bubble (one colour)
    openRun:         ['document-preview',              'external',   'document-open-symbolic'],           // a subagent's whole run
    agentChat:       ['dialog-messages',               'chat',       'chat-bubbles-symbolic'],            // a subagent's own chat (Talpy Chat's agent panel), on its line
    newChat:         ['chat-new-symbolic.svg',         'newChat',    'chat-new-symbolic'],
    allow:           ['dialog-ok',                     'check',      'object-select-symbolic'],
    always:          ['dialog-ok-apply',               'checkAll',   'object-select-symbolic'],
    deny:            ['dialog-cancel',                 'deny',       'action-unavailable-symbolic'],
    reviewed:        ['dialog-ok',                     'check',      'object-select-symbolic'],
    markReviewed:    ['view-task',                     'task',       'view-list-bullet-symbolic'],
    commit:          ['vcs-commit',                    'commit',     'emblem-ok-symbolic'],
    signIn:          ['go-next',                       null,         'go-next-symbolic'],
    signOut:         ['system-log-out',                'logout',     'system-log-out-symbolic'],          // an account, an SSH host's connection
    addAccount:      ['list-add-user',                 'user',       'contact-new-symbolic'],
    download:        ['download',                      null,         'folder-download-symbolic'],
    dictate:         ['audio-input-microphone',        'mic',        'audio-input-microphone-symbolic'],
    attach:          ['mail-attachment',               'attach',     'mail-attachment-symbolic'],
    screenshot:      ['camera-photo',                  'camera',     'camera-photo-symbolic'],
    chooseFolder:    ['folder-open',                   'folder',     'folder-open-symbolic'],
    previous:        ['go-previous',                   'chevron',    'go-previous-symbolic'],
    next:            ['go-next',                       'chevron',    'go-next-symbolic'],
    goTo:            ['go-next',                       'chevron',    'go-next-symbolic'],                 // the chat that needs you, a project in its tab
    more:            ['go-down-skip',                  'more',       'go-bottom-symbolic'],               // Show N more
    earlier:         ['go-up',                         'chevron',    'go-up-symbolic'],                   // Show earlier; a bookmark further back than what's shown (VS Code turns its chevron)
    folded:          ['arrow-right',                   'chevron',    'pan-end-symbolic'],                 // a fold, closed
    unfolded:        ['arrow-down',                    'chevron',    'pan-down-symbolic'],                // (VS Code turns its chevron)
    expandAll:       ['expand-all',                    null,         'pan-down-symbolic'],
    collapseAll:     ['collapse-all',                  null,         'pan-up-symbolic'],
    compact:         ['collapse',                      'compress',   'view-restore-symbolic'],                            // Talpy Chat: Compact now (the context tag's menu)
    quote:           ['format-text-blockquote',        'quote',      'mail-reply-sender-symbolic'],       // Talpy Chat: Reply to this (a selection, quoted in the box)
    sideQuestions:   ['side-questions-symbolic.svg',   'question',   'dialog-question-symbolic'],         // Talpy Chat: the side questions panel (Claude's /btw beside the chat; a bubble asking, VS Code's shape)
    explain:         ['explain-symbolic.svg',          'lightbulb',  'dialog-information-symbolic'],      // Talpy Chat: Explain this (a selection, asked as a side question; Breeze's help-hint is an "i")
    peekOpen:        ['arrow-up',                      'chevron',    'pan-up-symbolic'],                  // what's under a line, shown
    peekClosed:      ['arrow-down',                    'chevron',    'pan-down-symbolic'],
    zoomIn:          ['zoom-in',                       'zoomIn',     'zoom-in-symbolic'],
    zoomOut:         ['zoom-out',                      'zoomOut',    'zoom-out-symbolic'],
    sideBySide:      ['view-split-left-right',         'columns',    'view-dual-symbolic'],
    aboveBelow:      ['view-split-top-bottom',         'rows',       'view-paged-symbolic'],
    focus:           ['view-filter',                   'target',     'view-filter-symbolic'],             // Focus view (VS Code: its Zen Mode's target; its funnel is the colour filter's)
    showAll:         ['view-list-details',             'listFlat',   'view-list-symbolic'],               // out of Focus view (VS Code: its View as List)
    search:          ['edit-find',                     'search',     'edit-find-symbolic'],
    findPrevious:    ['go-up',                         'chevron',    'go-up-symbolic'],                   // Talpy Chat's find bar: the match before (VS Code turns its chevron)
    findNext:        ['go-down',                       'chevron',    'go-down-symbolic'],                 // and the next one
    settings:        ['configure',                     'gear',       'emblem-system-symbolic'],
    password:        ['dialog-password',               null,         'dialog-password-symbolic'],
    web:             ['globe',                         'external',   'web-browser-symbolic'],
    play:            ['media-playback-start',          'play',       'media-playback-start-symbolic'],    // Play with Talpy
    origin:          ['go-previous',                   'back',       'go-previous-symbolic'],             // the chat that made a plan
    playful:         ['games-config-options',          'play',       'applications-games-symbolic'],      // Playful Talpy (a toggle)
    ticked:          ['dialog-ok',                     null,         'object-select-symbolic'],           // a menu's ticked item (GNOME)
    accounts:        ['system-users',                  'user',       'system-users-symbolic'],
    // (the settings' categories: General is settings, Chats chats, Recap recap,
    // Hosts host, Accounts accounts; VS Code's Settings editor shows no icons)
    notifications:   ['notifications',                 null,         'preferences-system-notifications-symbolic'],
    usageLimits:     ['speedometer',                   null,         'power-profile-performance-symbolic'],
    pet:             ['talpy.svg',                     null,         'emoji-nature-symbolic'],            // Talpy, the pet (Plasma: his own picture, as pets/talpy.svg)
    advanced:        ['tools',                         null,         'preferences-other-symbolic'],
    chooseFile:      ['document-open',                 null,         'document-open-symbolic'],
    vscodeApp:       ['vscode',                        null,         'text-editor-symbolic'],             // VS Code's own icon (GNOME: if it has none)
    talpyChatLogo:   ['talpy-chat.svg',                null,         'chat-bubbles-symbolic'],            // Talpy Chat's own icon, in colour: the Open in switch (VS Code: an image, TalpyChatLogo in icons.tsx)
    showSource:      ['code-context',                  'code',       'text-x-script-symbolic'],           // a page Claude made: its source, in Talpy Chat
    // ---- what Claude made, folded under its step in Talpy Chat (a plan: plan)
    madePicture:     ['insert-image',                  'image',      'image-x-generic-symbolic'],
    madeVideo:       ['camera-video',                  'film',       'video-x-generic-symbolic'],         // (Plasma's Talpy Chat has a video as a madeFile)
    madePage:        ['globe',                         'globe',      'text-html-symbolic'],
    madeFile:        ['note',                          'note',       'text-x-generic-symbolic'],
    // ---- things
    chats:           ['dialog-messages',               'chat',       'user-available-symbolic'],          // the Talpy Den tab (GNOME: a speech bubble Adwaita and Yaru have)
    account:         ['user-identity',                 'user',       'avatar-default-symbolic'],
    accountOut:      ['im-user-offline',               'user',       'avatar-default-symbolic'],          // not signed in
    host:            ['network-server',                'server',     'network-server-symbolic'],
    container:       ['container-symbolic.svg',        'box',        'package-x-generic-symbolic'],       // a Docker, Podman or nerdctl container (Breeze has no plain box)
    computer:        ['computer',                      'desktop',    'computer-symbolic'],
    plan:            ['view-task',                     'task',       'view-list-bullet-symbolic'],
    project:         ['folder',                        'folder',     'folder-symbolic'],
    folder:          ['folder',                        'folder',     'folder-symbolic'],
    home:            ['user-home',                     'folder',     'user-home-symbolic'],
    terminal:        ['utilities-terminal',            'terminal',   'utilities-terminal-symbolic'],
    phone:           ['smartphone',                    null,         'phone-symbolic'],
    remoteControl:   ['smartphone',                    'phone',      'phone-symbolic'],                   // Remote Control: a chat claude.ai/code and the Claude app show (a phone, as Claude's VS Code panel draws it)
    recap:           ['view-statistics',               'chart',      'x-office-presentation-symbolic'],   // (GNOME: a board with a chart; Settings' usage icon isn't in Adwaita or Yaru)
    tipWaits:        ['clock',                         'clock',      'alarm-symbolic'],                   // the Recap's tip about the time chats waited for you
    tipLimits:       ['speedometer',                   'gauge',      'power-profile-performance-symbolic'], // the Recap's tip about usage limits
    tip:             ['help-hint',                     'lightbulb',  'dialog-information-symbolic'],      // the Recap's other tips (Claude Code's /usage)
    permissions:     ['object-locked',                 'shield',     'security-medium-symbolic'],
    away:            ['view-history',                  'clock',      'document-open-recent-symbolic'],    // while you were away
    info:            ['help-about',                    null,         'help-about-symbolic'],
    question:        ['help-about',                    null,         'dialog-question-symbolic'],
    memoryUser:      ['user-identity',                 'user',       'avatar-default-symbolic'],
    memoryFeedback:  ['dialog-messages',               'chat',       'chat-bubbles-symbolic'],
    memoryProject:   ['folder-documents',              'folder',     'folder-documents-symbolic'],
    memoryReference: ['bookmarks',                     'bookmark',   'user-bookmarks-symbolic'],
    memoryAccount:   ['configure',                     'sliders',    'emblem-system-symbolic'],           // the account's CLAUDE.md (Breeze's configure: two sliders)
    memoryNote:      ['note',                          'note',       'text-x-generic-symbolic'],
    trusted:         ['folder-locked',                 'folderLock', 'folder-symbolic'],                  // permissions: a trusted folder
    mcp:             ['network-connect',               'plug',       'network-transmit-receive-symbolic'], // an MCP server
    webAccess:       ['globe',                         'globe',      'web-browser-symbolic'],             // fetching from the web
    allowed:         ['dialog-ok',                     'check',      'object-select-symbolic'],           // a command you allowed
    picked:          ['dialog-ok',                     'check',      'object-select-symbolic'],           // an option you picked, answering Claude's question
    // ---- states: the only colored ones
    warning:         ['dialog-warning',                'warning',    'dialog-warning-symbolic'],
    error:           ['dialog-error',                  'error',      'dialog-error-symbolic'],
    failed:          ['window-close',                  'close',      'window-close-symbolic'],       // tests that failed: a ×, red
    done:            ['dialog-ok',                     'check',      'emblem-ok-symbolic']
};

// The meanings Breeze itself draws in color (they say something is wrong)
export const COLORED = ['warning', 'error'];

// The icons colored where the color says something, in the theme's colors
// (the icon itself: never its button's or tag's box): red for what takes
// something away or went wrong, green for what's done or allowed, orange for
// a warning, a starred one yellow. Every other icon is plain.
export const TONES = {
    cancel: 'negative', deny: 'negative', delete: 'negative', erase: 'negative', error: 'negative', failed: 'negative',
    done: 'positive', reviewed: 'positive', allow: 'positive', always: 'positive', allowed: 'positive',
    warning: 'neutral',
    starred: 'star'
};
export const STAR = '#e0a800';   // (a star's yellow, the same everywhere)

// A meaning's icon color in QML (Kirigami.Theme), or transparent: not colored
export function color(meaning, theme) {
    const tone = TONES[meaning];
    return tone === 'negative' ? theme.negativeTextColor : tone === 'positive' ? theme.positiveTextColor
        : tone === 'neutral' ? theme.neutralTextColor : tone === 'star' ? STAR : 'transparent';
}

function column(n) {
    const out = {};
    for (const key of Object.keys(TABLE))
        out[key] = TABLE[key][n];
    return out;
}

export const plasma = column(0);
export const vscode = column(1);
export const gnome = column(2);
export const meanings = Object.keys(TABLE);

// A memory's icon by its kind (a note about you, feedback, a project, a
// reference, the account's CLAUDE.md, else a note): the meaning's name
export function memoryMeaning(type) {
    return ({ user: 'memoryUser', feedback: 'memoryFeedback', project: 'memoryProject', reference: 'memoryReference',
              account: 'memoryAccount' })[type] || 'memoryNote';
}
