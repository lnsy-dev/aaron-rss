/**
 * Lifecycle patch for @lnsy/command-panel.
 *
 * The published component calls this.initialize() inside its constructor and
 * appends children to itself. Chromium (and the custom elements spec) throw
 * when document.createElement returns an element that already has children.
 *
 * This module intercepts registration of the <command-panel> element and
 * wraps the class so initialization runs from connectedCallback instead.
 * The original methods (addCommand, openPanel, etc.) are inherited unchanged.
 */

const originalDefine = customElements.define;

customElements.define = function (name, constructor, options) {
  if (name !== 'command-panel') {
    return originalDefine.call(this, name, constructor, options);
  }

  class FixedCommandPanel extends constructor {
    constructor() {
      super();
    }

    /**
     * Register a command, optionally carrying key-cap labels for the
     * keyboard shortcut that triggers it (e.g. ['⌘', 'D'] or
     * ['Ctrl', 'D']). Labels are rendered right of the command name by
     * renderCommands(); commands without labels show no hint.
     *
     * @param {string} name - Non-empty command name
     * @param {string} [icon] - Optional icon glyph
     * @param {Function} callback - Action to run when the command runs
     * @param {string[]} [keys] - Optional key-cap labels, one per key
     * @returns {void}
     */
    addCommand(name, icon, callback, keys) {
      if (!Array.isArray(keys) || keys.length === 0) {
        keys = undefined;
      }
      // The base implementation validates name and callback and pushes the
      // command; add the keys field on top of what it stores. Attach only
      // when the base actually registered the command, never to an earlier
      // entry left over from a rejected call.
      const countBefore = this.commands.length;
      constructor.prototype.addCommand.call(this, name, icon, callback);
      if (keys && this.commands.length > countBefore) {
        this.commands[this.commands.length - 1].keys = keys;
      }
    }

    /**
     * Render the command rows, then decorate each row that belongs to a
     * command with key-cap labels.
     *
     * The base implementation builds one li.command-item per entry of
     * filteredCommands (or a single li.no-results when the list is empty),
     * so rows and commands correspond by index whenever there is anything
     * to decorate.
     *
     * @returns {void}
     */
    renderCommands() {
      constructor.prototype.renderCommands.call(this);
      if (this.filteredCommands.length === 0) {
        return;
      }
      const items = this.commandList.querySelectorAll('li.command-item');
      this.filteredCommands.forEach((command, index) => {
        const item = items[index];
        if (!item || !command.keys || command.keys.length === 0) {
          return;
        }
        const keys = document.createElement('span');
        keys.className = 'command-keys';
        for (const label of command.keys) {
          const key = document.createElement('kbd');
          key.className = 'command-key';
          key.textContent = label;
          keys.appendChild(key);
        }
        item.appendChild(keys);
      });
    }

    /**
     * The base constructor invokes initialize(). We must not create children
     * here, but we do need a commands array so addCommand() can be called
     * before the element is connected.
     */
    initialize() {
      if (!this.commands) {
        this.commands = [];
      }
    }

    connectedCallback() {
      // Let the base class run its own connectedCallback (preInit), which is
      // now safe because our initialize() only touches the commands array.
      if (super.connectedCallback) {
        super.connectedCallback();
      }

      if (this._commandPanelInitialized) {
        return;
      }
      this._commandPanelInitialized = true;

      // Capture any commands registered before the element was connected.
      const queuedCommands = this.commands || [];

      // Run the real component initialization now that DOM access is allowed.
      constructor.prototype.initialize.call(this);

      // Restore pre-registered commands and refresh the list.
      for (const command of queuedCommands) {
        this.commands.push(command);
      }
      this.filteredCommands = [...this.commands];
      this.selectedIndex = 0;
      constructor.prototype.renderCommands.call(this);

      // Prevent Escape from bubbling out of the command panel. The panel is
      // rendered on top of modals such as the article viewer; without this,
      // pressing Escape would close both the panel and the viewer behind it.
      this.dialog.addEventListener(
        'keydown',
        (event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
          }
        },
        true
      );

      // The base component only supports a single shortcut via its
      // `open-keys` attribute. Bind an additional Cmd+P (macOS) / Ctrl+P
      // shortcut so the panel can be opened without the Shift modifier.
      // preventDefault stops the browser's default Print dialog.
      this._commandPanelExtraListener = (event) => {
        if (event.key.toLowerCase() !== 'p') return;
        if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) {
          event.preventDefault();
          if (!this.dialog.open) {
            this.openPanel();
          }
        }
      };
      document.addEventListener('keydown', this._commandPanelExtraListener);
    }

    disconnectedCallback() {
      if (this._commandPanelExtraListener) {
        document.removeEventListener('keydown', this._commandPanelExtraListener);
        this._commandPanelExtraListener = null;
      }
      if (super.disconnectedCallback) {
        super.disconnectedCallback();
      }
    }
  }

  return originalDefine.call(this, name, FixedCommandPanel, options);
};
