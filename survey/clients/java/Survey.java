// java clients/java/Survey.java <case> <base url> <warm>
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse.BodyHandlers;

class Survey {
    static final String BODY = "{\"amount\":10000}";

    public static void main(String[] args) throws Exception {
        var url = URI.create(args[1] + "/charges");
        boolean warm = args[2].equals("warm");
        try {
            if (args[0].equals("HttpClient")) {
                var client = HttpClient.newHttpClient();
                if (warm) client.send(HttpRequest.newBuilder(url).build(), BodyHandlers.ofString());
                var post = HttpRequest.newBuilder(url).POST(HttpRequest.BodyPublishers.ofString(BODY));
                client.send(post.build(), BodyHandlers.ofString());
            } else {
                if (warm) url.toURL().openStream().readAllBytes();
                var connection = (HttpURLConnection) url.toURL().openConnection();
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.getOutputStream().write(BODY.getBytes());
                connection.getInputStream().readAllBytes();
            }
        } catch (java.io.IOException e) {
            System.err.println(e);
        }
    }
}
