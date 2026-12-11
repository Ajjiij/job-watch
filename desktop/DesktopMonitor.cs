using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

internal sealed class DesktopMonitor
{
    internal static readonly TimeSpan Interval = TimeSpan.FromHours(1);
    internal static readonly string DefaultDirectory = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "JobWatch");
    private readonly string directory;
    private readonly DateTime seedTime;

    internal string StatePath { get { return Path.Combine(directory, "state.json"); } }

    internal sealed class Result
    {
        public int SuccessfulLists { get; set; }
        public string[] Status { get; set; }
    }

    internal DesktopMonitor(string directory, DateTime seedTime)
    {
        this.directory = directory;
        this.seedTime = seedTime;
    }

    internal Result Check(CancellationToken cancel)
    {
        Directory.CreateDirectory(directory);
        SeedState();
        var engine = UnpackEngine();
        cancel.ThrowIfCancellationRequested();
        using (var process = new Process())
        {
            process.StartInfo = new ProcessStartInfo {
                FileName = Path.Combine(engine, "node.exe"),
                Arguments = "refresh.mjs \"" + StatePath + "\"",
                WorkingDirectory = engine, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, StandardOutputEncoding = Encoding.UTF8,
                RedirectStandardError = true, StandardErrorEncoding = Encoding.UTF8
            };
            process.Start();
            var stdout = process.StandardOutput.ReadToEndAsync();
            var stderr = process.StandardError.ReadToEndAsync();
            using (cancel.Register(delegate { Stop(process); }))
            {
                if (!process.WaitForExit(190000))
                {
                    Stop(process);
                    throw new TimeoutException("官网检查超时");
                }
                cancel.ThrowIfCancellationRequested();
                if (process.ExitCode != 0) throw new InvalidOperationException(stderr.GetAwaiter().GetResult().Trim());
                return new JavaScriptSerializer().Deserialize<Result>(stdout.GetAwaiter().GetResult());
            }
        }
    }

    private static void Stop(Process process)
    {
        try { if (!process.HasExited) process.Kill(); }
        catch (InvalidOperationException) { }
        catch (System.ComponentModel.Win32Exception) { }
    }

    private void SeedState()
    {
        if (File.Exists(StatePath)) return;
        using (var data = Assembly.GetExecutingAssembly().GetManifestResourceStream("SeedState.json"))
        using (var output = File.Create(StatePath)) data.CopyTo(output);
        File.SetLastWriteTimeUtc(StatePath, seedTime.ToUniversalTime());
    }

    private string UnpackEngine()
    {
        using (var data = Assembly.GetExecutingAssembly().GetManifestResourceStream("Engine.zip"))
        using (var sha = SHA256.Create())
        {
            var version = BitConverter.ToString(sha.ComputeHash(data)).Replace("-", "").Substring(0, 20);
            var path = Path.Combine(directory, "engine-" + version);
            if (Directory.Exists(path)) return path;
            data.Position = 0;
            var staging = Path.Combine(directory, "engine-tmp-" + Guid.NewGuid().ToString("N"));
            try
            {
                using (var zip = new ZipArchive(data, ZipArchiveMode.Read, true)) zip.ExtractToDirectory(staging);
                Directory.Move(staging, path);
            }
            finally
            {
                if (Directory.Exists(staging)) Directory.Delete(staging, true);
            }
            return path;
        }
    }
}
