using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
[assembly: AssemblyTitle("wdb-scrcpy")]
[assembly: AssemblyDescription("wdb-scrcpy command launcher")]
[assembly: AssemblyVersion("0.1.1.0")]
internal static class WindowsLauncher {
    private static string Quote(string value) {
        var result=new StringBuilder("\""); int slashes=0;
        foreach(char ch in value) {
            if(ch=='\\') { slashes++; continue; }
            if(ch=='\"') { result.Append('\\',slashes*2+1); result.Append(ch); }
            else { result.Append('\\',slashes); result.Append(ch); }
            slashes=0;
        }
        result.Append('\\',slashes*2); result.Append('"'); return result.ToString();
    }
    private static int Main(string[] args) {
        var commandName=Path.GetFileNameWithoutExtension(Assembly.GetExecutingAssembly().Location);
        try {
            var directory=Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            var root=File.ReadAllText(Path.Combine(directory,".wdb-scrcpy-home"),Encoding.UTF8).Trim();
            var version=File.ReadAllText(Path.Combine(root,"current"),Encoding.UTF8).Trim();
            if(!Regex.IsMatch(version,@"^\d+\.\d+\.\d+(-[A-Za-z0-9.-]+)?$")) throw new InvalidDataException("Invalid installed version");
            var payload=Path.Combine(root,"versions",version);
            var node=Path.Combine(payload,"runtime","node.exe");
            var entry=String.Equals(commandName,"wdb",StringComparison.OrdinalIgnoreCase)
                ? Path.Combine(payload,"node_modules","windows-debug-bridge","bin","wdb.js")
                : Path.Combine(payload,"bin","wdb-scrcpy.js");
            var command=new StringBuilder(Quote(entry));
            foreach(var arg in args) command.Append(" ").Append(Quote(arg));
            using(var child=new Process { StartInfo=new ProcessStartInfo(node,command.ToString()) {UseShellExecute=false} }) {
                ConsoleCancelEventHandler cancel=(sender,e)=>{e.Cancel=true;};
                Console.CancelKeyPress+=cancel;
                try { child.Start(); child.WaitForExit(); return child.ExitCode; }
                finally { Console.CancelKeyPress-=cancel; }
            }
        } catch(Exception e) { Console.Error.WriteLine(commandName+": "+e.Message); return 1; }
    }
}
