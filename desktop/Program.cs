using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Navigation;
using System.Windows.Threading;

internal sealed class Board
{
    private static readonly Dictionary<string, string> Sources = new Dictionary<string, string> {
        { "jobs.bilibili.com", "哔哩哔哩" }, { "job.xiaohongshu.com", "小红书" }, { "talent.baidu.com", "百度" }
    };
    private readonly Window window;
    private readonly TextBox search;
    private readonly ComboBox source;
    private readonly TextBlock count;
    private readonly TextBlock status;
    private readonly StackPanel list;
    private readonly Action<Uri> navigate;
    private readonly JavaScriptSerializer json = new JavaScriptSerializer();
    private readonly CancellationTokenSource closing = new CancellationTokenSource();
    private readonly DispatcherTimer automatic = new DispatcherTimer();
    private Snapshot snapshot;
    private bool usingLocal;
    private string refreshNote;
    private string refreshDetails;
    private bool checking;

    private sealed class Role
    {
        public string Title { get; set; }
        public string Url { get; set; }
    }

    private sealed class Snapshot
    {
        public DateTime Timestamp { get; set; }
        public List<Role> Jobs { get; set; }
    }

    private sealed class MonitorState { public Dictionary<string, SavedList> Lists { get; set; } }
    private sealed class SavedList { public List<Role> Matches { get; set; } }

    private Board(Action<Uri> navigate)
    {
        this.navigate = navigate;
        var assembly = Assembly.GetExecutingAssembly();
        using (var stream = assembly.GetManifestResourceStream("Window.xaml"))
            window = (Window)XamlReader.Load(stream);
        Snapshot bundled;
        using (var reader = new StreamReader(assembly.GetManifestResourceStream("Snapshot.json")))
            bundled = json.Deserialize<Snapshot>(reader.ReadToEnd());
        var local = LoadLocal(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "state.json"), bundled.Timestamp) ?? bundled;
        var cached = LoadLocal(Path.Combine(DesktopMonitor.DefaultDirectory, "state.json"), local.Timestamp);
        if (cached != null) local = cached;
        snapshot = local ?? bundled;
        usingLocal = local != bundled;

        search = (TextBox)window.FindName("Search");
        source = (ComboBox)window.FindName("Source");
        count = (TextBlock)window.FindName("Count");
        status = (TextBlock)window.FindName("Status");
        list = (StackPanel)window.FindName("Jobs");
        source.ItemsSource = new[] { "全部来源", "哔哩哔哩", "小红书", "百度" };
        source.SelectedIndex = 0;
        source.SelectionChanged += delegate { Render(); };
        search.TextChanged += delegate { Render(); };
        window.PreviewKeyDown += delegate(object sender, KeyEventArgs args) {
            if (args.Key != Key.F || Keyboard.Modifiers != ModifierKeys.Control) return;
            search.Focus();
            search.SelectAll();
            args.Handled = true;
        };
        Render();
    }

    private Snapshot LoadLocal(string path, DateTime earliest)
    {
        try
        {
            if (!File.Exists(path)) return null;
            var time = File.GetLastWriteTimeUtc(path);
            if (time < earliest.ToUniversalTime()) return null;
            var state = json.Deserialize<MonitorState>(File.ReadAllText(path));
            if (state == null || state.Lists == null || state.Lists.Count == 0) return null;
            var jobs = state.Lists.Values.Where(item => item != null && item.Matches != null)
                .SelectMany(item => item.Matches).ToList();
            return new Snapshot { Timestamp = time, Jobs = jobs };
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
        catch (ArgumentException) { return null; }
        catch (InvalidOperationException) { return null; }
    }

    private void EnableAutomaticChecks()
    {
        var monitor = new DesktopMonitor(DesktopMonitor.DefaultDirectory, snapshot.Timestamp);
        automatic.Interval = DesktopMonitor.Interval;
        automatic.Tick += async delegate { await Refresh(monitor); };
        window.Loaded += async delegate { automatic.Start(); await Refresh(monitor); };
        window.Closed += delegate { automatic.Stop(); closing.Cancel(); };
    }

    private async Task Refresh(DesktopMonitor monitor)
    {
        if (checking) return;
        checking = true;
        refreshNote = "正在检查官网…";
        refreshDetails = null;
        UpdateStatus();
        try
        {
            var result = await Task.Run(() => monitor.Check(closing.Token), closing.Token);
            if (closing.IsCancellationRequested) return;
            var updated = result.SuccessfulLists > 0 ? LoadLocal(monitor.StatePath, DateTime.MinValue) : null;
            if (updated != null)
            {
                snapshot = updated;
                usingLocal = true;
            }
            refreshNote = updated == null ? "本次检查未完成，保留上次结果" :
                result.SuccessfulLists == 3 ? "每小时自动检查 · 三家官网已检查" :
                String.Format("每小时自动检查 · 成功 {0}/3，失败的来源保留上次结果", result.SuccessfulLists);
            var details = result.Status ?? new string[0];
            refreshDetails = String.Join("\n", details.Select(line => line.Split('\n')[0]));
            Render();
        }
        catch (OperationCanceledException) { }
        catch (Exception error)
        {
            refreshNote = "本次检查未完成，保留上次结果";
            refreshDetails = error.Message.Split('\n')[0];
            UpdateStatus();
        }
        finally { checking = false; }
    }

    private static Uri OfficialLink(string url)
    {
        Uri uri;
        if (!Uri.TryCreate(url, UriKind.Absolute, out uri) || uri.Scheme != Uri.UriSchemeHttps ||
            !uri.IsDefaultPort || uri.UserInfo.Length != 0 || !Sources.ContainsKey(uri.Host)) return null;
        return uri;
    }

    private void Render()
    {
        list.Children.Clear();
        var shown = new HashSet<Uri>();
        var selected = source.SelectedItem as string;
        var query = search.Text.Trim();
        foreach (var job in snapshot.Jobs)
        {
            if (job == null || String.IsNullOrWhiteSpace(job.Title)) continue;
            var uri = OfficialLink(job.Url);
            if (uri == null) continue;
            var label = Sources[uri.Host];
            if (source.SelectedIndex > 0 && label != selected) continue;
            if (job.Title.IndexOf(query, StringComparison.OrdinalIgnoreCase) < 0 || !shown.Add(uri)) continue;
            list.Children.Add(CreateRow(job.Title, uri, label));
        }
        count.Text = String.Format("{0} 个匹配岗位", shown.Count);
        if (shown.Count == 0)
            list.Children.Add(new TextBlock {
                Text = "当前筛选下没有岗位。可更换来源或清空搜索。", Margin = new Thickness(17, 25, 17, 15),
                TextWrapping = TextWrapping.Wrap, Foreground = (Brush)window.FindResource("Muted")
            });
        UpdateStatus();
    }

    private void UpdateStatus()
    {
        var localTime = TimeZoneInfo.ConvertTimeBySystemTimeZoneId(snapshot.Timestamp.ToUniversalTime(), "China Standard Time");
        var note = refreshNote ?? "打开时检查 · 此后每小时检查";
        var data = usingLocal ? "记录" : "内置快照";
        status.Text = String.Format("{0}  |  {1} {2:MM-dd HH:mm}（北京时间）", note, data, localTime);
        status.ToolTip = refreshDetails;
    }

    private Border CreateRow(string title, Uri uri, string label)
    {
        var row = new Grid { Margin = new Thickness(17, 0, 17, 0), MinHeight = 47 };
        row.ColumnDefinitions.Add(new ColumnDefinition());
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var titleBlock = new TextBlock { FontSize = 15, FontWeight = FontWeights.SemiBold,
            VerticalAlignment = VerticalAlignment.Center, TextWrapping = TextWrapping.Wrap,
            Margin = new Thickness(0, 9, 15, 9) };
        var link = new Hyperlink(new Run(title)) { NavigateUri = uri, Style = (Style)window.FindResource("Link"),
            ToolTip = uri.AbsoluteUri };
        link.RequestNavigate += OpenLink;
        titleBlock.Inlines.Add(link);
        row.Children.Add(titleBlock);
        var company = new TextBlock { Text = label, FontSize = 12, Foreground = (Brush)window.FindResource("Muted"),
            VerticalAlignment = VerticalAlignment.Center };
        Grid.SetColumn(company, 1);
        row.Children.Add(company);
        return new Border { Child = row, BorderBrush = (Brush)window.FindResource("Rule"), BorderThickness = new Thickness(0, 1, 0, 0) };
    }

    private void OpenLink(object sender, RequestNavigateEventArgs args)
    {
        args.Handled = true;
        try { navigate(args.Uri); }
        catch (System.ComponentModel.Win32Exception) { status.Text = "无法打开链接，请检查 Windows 的默认浏览器设置。"; }
    }

    private void Verify(string screenshot, int width, int height, List<Uri> navigations)
    {
        var total = list.Children.Count;
        if (total == 0 || !(list.Children[0] is Border)) throw new InvalidOperationException("No job links found.");
        var firstRow = (Grid)((Border)list.Children[0]).Child;
        var first = (Hyperlink)((TextBlock)firstRow.Children[0]).Inlines.FirstInline;
        first.RaiseEvent(new RequestNavigateEventArgs(first.NavigateUri, "") { RoutedEvent = Hyperlink.RequestNavigateEvent });
        if (navigations.Count != 1 || navigations[0] != first.NavigateUri) throw new InvalidOperationException("Job link failed.");
        search.Text = "__verify_no_matches__";
        if (count.Text != "0 个匹配岗位") throw new InvalidOperationException("Search did not filter jobs.");
        search.Clear();
        source.SelectedItem = Sources[first.NavigateUri.Host];
        foreach (Border item in list.Children)
        {
            var grid = (Grid)item.Child;
            if (((TextBlock)grid.Children[1]).Text != (string)source.SelectedItem) throw new InvalidOperationException("Source filter failed.");
        }
        source.SelectedIndex = 0;
        if (list.Children.Count != total) throw new InvalidOperationException("Could not restore the full list.");

        var layout = (Grid)window.FindName("Layout");
        window.Content = null;
        var surface = new Border { Background = window.Background, Child = layout };
        surface.Measure(new Size(width, height));
        surface.Arrange(new Rect(0, 0, width, height));
        surface.UpdateLayout();
        var bitmap = new RenderTargetBitmap(width, height, 96, 96, PixelFormats.Pbgra32);
        bitmap.Render(surface);
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(bitmap));
        using (var output = File.Create(screenshot)) encoder.Save(output);
    }

    [STAThread]
    internal static int Main(string[] args)
    {
        var app = new Application();
        if (args.Length == 2 && args[0] == "--verify-refresh")
        {
            try
            {
                var monitor = new DesktopMonitor(args[1], DateTime.UtcNow.AddDays(-1));
                var result = monitor.Check(CancellationToken.None);
                File.WriteAllText(Path.Combine(args[1], "verification.json"), new JavaScriptSerializer().Serialize(result));
                return result.SuccessfulLists == 3 ? 0 : 1;
            }
            catch (Exception error) { File.WriteAllText(Path.Combine(args[1], "verification-error.txt"), error.ToString()); return 2; }
        }
        if (args.Length == 4 && args[0] == "--verify")
        {
            try
            {
                var navigations = new List<Uri>();
                var board = new Board(navigations.Add);
                board.Verify(args[1], Int32.Parse(args[2]), Int32.Parse(args[3]), navigations);
                return 0;
            }
            catch (Exception error) { File.WriteAllText(args[1] + ".error.txt", error.ToString()); return 1; }
        }
        bool firstInstance;
        using (var instance = new Mutex(true, "Local\\JobWatchDesktop", out firstInstance))
        {
            if (!firstInstance) return 0;
            var live = new Board(uri => Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }));
            live.EnableAutomaticChecks();
            return app.Run(live.window);
        }
    }
}
