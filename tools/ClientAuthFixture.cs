using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;

// Loopback-only fake service; never connects to or creates accounts in production.
public sealed class ClientAuthFixture : IDisposable
{
    readonly TcpListener listener;
    readonly Thread worker;
    volatile bool running=true;
    public string Url { get; private set; }
    public volatile string LastPath,LastBody,LastAuthorization,MessageBody;
    public volatile int ReplyStatus=200;
    public volatile bool Malformed;
    public ClientAuthFixture()
    {
        listener=new TcpListener(IPAddress.Loopback,0);listener.Start();
        Url="http://127.0.0.1:"+((IPEndPoint)listener.LocalEndpoint).Port;
        worker=new Thread(Serve);worker.IsBackground=true;worker.Start();
    }
    void Serve()
    {
        while(running)try { using(var client=listener.AcceptTcpClient())using(var stream=client.GetStream()) {
            client.ReceiveTimeout=5000;client.SendTimeout=5000;
            var header=new StringBuilder();int b;
            while((b=stream.ReadByte())>=0){header.Append((char)b);if(header.ToString().EndsWith("\r\n\r\n"))break;}
            string[] lines=header.ToString().Split(new[]{"\r\n"},StringSplitOptions.None);
            LastPath=lines[0].Split(' ')[1];int length=0;LastAuthorization="";
            foreach(string line in lines){if(line.StartsWith("Content-Length:",StringComparison.OrdinalIgnoreCase))length=int.Parse(line.Substring(15).Trim());if(line.StartsWith("Authorization:",StringComparison.OrdinalIgnoreCase))LastAuthorization=line.Substring(14).Trim();}
            byte[] body=new byte[length];int read=0;while(read<length){int count=stream.Read(body,read,length-read);if(count==0)break;read+=count;}
            LastBody=Encoding.UTF8.GetString(body);
            bool message=LastPath=="/api/momo/messages";
            if(message)MessageBody=LastBody;
            int status=LastPath.Contains("/auth/")?ReplyStatus:200;
            string response=status!=200?"{\"error\":\"Wrong credentials\"}":LastPath.Contains("/auth/logout")?"{\"ok\":true}":LastPath.Contains("/auth/")?(Malformed?"{\"member\":{}}":"{\"member\":{\"id\":\"fixture\",\"username\":\"client_test\",\"nickname\":\"Test friend\"},\"token\":\"fixture-session\"}"):"[]";
            if(message)response="{\"id\":\"fixture-letter\",\"status\":\"sent\"}";
            byte[] payload=Encoding.UTF8.GetBytes(response);
            byte[] responseHeader=Encoding.ASCII.GetBytes("HTTP/1.1 "+status+" "+(status==200?"OK":"Unauthorized")+"\r\nContent-Type: application/json\r\nContent-Length: "+payload.Length+"\r\nConnection: close\r\n\r\n");
            stream.Write(responseHeader,0,responseHeader.Length);stream.Write(payload,0,payload.Length);
        } } catch { if(!running)return; }
    }
    public void Dispose(){running=false;listener.Stop();worker.Join(1000);}
}
